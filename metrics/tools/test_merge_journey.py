"""Unit tests for docker/merge_journey.py (run: python tools/test_merge_journey.py)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "docker"))
import merge_journey as m  # noqa: E402

HEADER = ",".join(m.FIELDS) + "\n"
SEED = HEADER + "com.example.idle,opening_loop,1,first_attempt,attempt_start,,,,false\n"
GAME = (HEADER
        + "com.game,opening_loop,1,game_ready,tech.load,phase,eq,boot,false\n"
        + "com.game,opening_loop,2,second_weapon,custom.item_equip,item_kind,eq,guns,false\n"
        + "com.game,opening_loop,2,second_weapon,custom.item_equip,equipped_count,gte,2,false\n"
        + "com.game,opening_loop,3,first_merge,item_change,reason,eq,merge,true\n")


def test_adds_a_game_funnel_and_keeps_others():
    out, added, skipped = m.merge(SEED, GAME)
    assert (added, skipped) == (1, 0)
    assert "com.example.idle,opening_loop,1,first_attempt" in out
    assert "com.game,opening_loop,2,second_weapon,custom.item_equip,equipped_count,gte,2,false" in out


def test_replaces_a_funnel_whole():
    out, _, _ = m.merge(SEED, HEADER + "com.example.idle,opening_loop,1,first_win,attempt_end,result,eq,win,false\n")
    assert "first_attempt" not in out and "first_win" in out


def test_skips_a_funnel_with_a_gap_and_keeps_the_old_version():
    bad = HEADER + "com.example.idle,opening_loop,2,first_win,attempt_end,result,eq,win,false\n"
    out, added, skipped = m.merge(SEED, bad)
    assert (added, skipped) == (0, 1)
    assert out.endswith("com.example.idle,opening_loop,1,first_attempt,attempt_start,,,,false\n")


def test_skips_a_funnel_with_an_invalid_row_only():
    bad = GAME + "com.other,loop,1,step,custom.x,count,gte,lots,false\n"
    out, added, skipped = m.merge(SEED, bad)
    assert (added, skipped) == (1, 1)
    assert "com.other" not in out


def test_rejects_inconsistent_step_rows():
    bad = HEADER + "com.game,f,1,a,custom.x,k,eq,v,false\ncom.game,f,1,b,custom.x,k2,eq,v,false\n"
    _, added, skipped = m.merge(SEED, bad)
    assert (added, skipped) == (0, 1)


def test_accepts_alternative_events_in_a_step():
    alt = HEADER + "com.game,f,1,ready,tech.load,phase,eq,boot,false\ncom.game,f,1,ready,custom.ready_after_consent,,,,false\n"
    out, added, skipped = m.merge(SEED, alt)
    assert (added, skipped) == (1, 0)
    assert "com.game,f,1,ready,custom.ready_after_consent,,,,false" in out


def test_rejects_alternative_events_that_disagree_on_follow_on():
    bad = HEADER + "com.game,f,1,ready,tech.load,phase,eq,boot,false\ncom.game,f,1,ready,custom.ready_after_consent,,,,true\n"
    _, added, skipped = m.merge(SEED, bad)
    assert (added, skipped) == (0, 1)


def test_wrong_header_changes_nothing():
    out, added, _ = m.merge(SEED, "id,name\nx,y\n")
    assert out == SEED and added == 0


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok  ", name)
