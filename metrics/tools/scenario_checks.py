"""Scenario checks that need a modified copy of the project (DuckDB only, no server).

1. Renaming a catalog entry moves all history to the new name and leaves no row under the old one.
2. Changing a game's stall threshold (and splitting pacing by two keys) (ARIES_GAME_CONFIG_CSV, merged by docker/merge_game_config.py)
   recomputes stalls from the same events.
3. A deployment's game catalog (ARIES_CATALOG_CSV, merged by docker/merge_catalog.py) names
   codes the seed does not know.
4. A deployment's journey funnel (ARIES_JOURNEY_CSV, merged by docker/merge_journey.py) is
   computed from the same events.
5. A game's telemetry gap threshold (game_config.telemetry_gap_ratio) changes which days are gaps.
6. A deployment's version settings (fallback_versions, min_version in ARIES_GAME_CONFIG_CSV, full
   header) change which new installs version_installs_daily flags.
"""

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parents[1]
VARS = '{as_of_date: "2026-11-12"}'


def build(project: Path, db: Path):
    env = {**os.environ, "ARIES_DUCKDB_PATH": str(db), "ARIES_DBT_TARGET": "duckdb"}
    subprocess.run([sys.executable, str(ROOT / "tools" / "load_fixture.py"), "duckdb", str(ROOT / "fixtures" / "events.jsonl")], env=env, check=True, capture_output=True)
    subprocess.run(["dbt", "build", "--profiles-dir", str(project), "--project-dir", str(project), "--vars", VARS], env=env, check=True, capture_output=True)
    return duckdb.connect(str(db), read_only=True)


def main():
    failures = 0
    with tempfile.TemporaryDirectory() as tmp:
        project = Path(tmp) / "metrics"
        shutil.copytree(ROOT, project, ignore=shutil.ignore_patterns(".venv", "target", "*.duckdb", "logs"))

        (project / "seeds" / "catalog.csv").write_text((project / "seeds" / "catalog.csv").read_text().replace("Shotgun T4", "Heavy Shotgun"))
        # The stall threshold comes from the deployment (ARIES_GAME_CONFIG_CSV), not from the repository.
        # The older header (no ad or error events) is still accepted. The journey game splits pacing
        # by two keys: power level and weapons equipped.
        game_config = ("app_id,stall_attempts,encounter_key,segment_key,pacing_exclude,campaign_key,ad_grant_event,ad_grant_success\n"
                       "com.example.idle,1,stage,,,,,\n"
                       "com.example.journey,5,level,power_level;equipped_count,entry_type=sweep;resumed=true,,,\n")
        subprocess.run([sys.executable, str(project / "docker" / "merge_game_config.py"), str(project / "seeds" / "game_config.csv")],
                       env={**os.environ, "ARIES_GAME_CONFIG_CSV": game_config}, check=True, capture_output=True)
        # The same deployment, now with the current header, lowers idle's telemetry gap threshold to 0.2
        # and sets no encounter_key, so its stalls are per whole context.
        gap_config = ("app_id,stall_attempts,encounter_key,segment_key,pacing_exclude,campaign_key,ad_grant_event,ad_grant_success,"
                      "ad_show_event,ad_failure_event,error_event,attribution_status_event,telemetry_gap_ratio\n"
                      "com.example.idle,1,,,,,,,,,,,0.2\n")
        subprocess.run([sys.executable, str(project / "docker" / "merge_game_config.py"), str(project / "seeds" / "game_config.csv")],
                       env={**os.environ, "ARIES_GAME_CONFIG_CSV": gap_config}, check=True, capture_output=True)
        # A row with the full header: the versions game raises its minimum to 2.1.0.
        versions_config = ("app_id,stall_attempts,encounter_key,segment_key,pacing_exclude,campaign_key,ad_grant_event,ad_grant_success,"
                           "ad_show_event,ad_failure_event,error_event,attribution_status_event,telemetry_gap_ratio,fallback_versions,min_version\n"
                           "com.example.versions,5,,,,,,,,,,,,0.1.0,2.1.0\n")
        subprocess.run([sys.executable, str(project / "docker" / "merge_game_config.py"), str(project / "seeds" / "game_config.csv")],
                       env={**os.environ, "ARIES_GAME_CONFIG_CSV": versions_config}, check=True, capture_output=True)
        game_catalog = "app_id,kind,code,display_name\ncom.example.idle,placement,main_menu,Main menu banner\n"
        subprocess.run([sys.executable, str(project / "docker" / "merge_catalog.py"), str(project / "seeds" / "catalog.csv")],
                       env={**os.environ, "ARIES_CATALOG_CSV": game_catalog}, check=True, capture_output=True)
        game_journey = ("app_id,funnel_id,step_index,step_name,event_name,property,operator,value,follow_on\n"
                        "com.example.idle,first_clear,1,first_win,attempt_end,result,eq,win,false\n"
                        # One event per step (the original format) next to the same step with an
                        # alternative event for players who grant consent after the game is ready.
                        "com.example.journey,boot_only,1,game_ready,tech.load,phase,eq,boot,false\n"
                        "com.example.journey,boot_or_consent,1,game_ready,tech.load,phase,eq,boot,false\n"
                        "com.example.journey,boot_or_consent,1,game_ready,custom.ready_after_consent,,,,false\n")
        subprocess.run([sys.executable, str(project / "docker" / "merge_journey.py"), str(project / "seeds" / "journey_steps.csv")],
                       env={**os.environ, "ARIES_JOURNEY_CSV": game_journey}, check=True, capture_output=True)
        con = build(project, Path(tmp) / "scenario.duckdb")

        names = con.execute("select item_name, sum(quantity) from aries_metrics.item_changes_daily where item_id = 'gun_t4' group by item_name").fetchall()
        if names != [("Heavy Shotgun", 1.0)]:
            print(f"FAIL catalog rename: {names}")
            failures += 1
        else:
            print("ok   catalog rename: all gun_t4 history appears as 'Heavy Shotgun'")

        stalled = sorted(r[0] for r in con.execute("select install_id from aries_metrics.attempt_stall where stalled").fetchall())
        if stalled != ["inst-I1", "inst-I2"]:
            print(f"FAIL stall threshold 1: stalled {stalled}, expected I1 and I2")
            failures += 1
        else:
            print("ok   stall threshold changed to 1: I1 and I2 stalled, recomputed from the same events")
        order = con.execute("select context_key, context_mode, context_order from aries_metrics.stall_summary where app_id = 'com.example.idle'").fetchall()
        if len(order) != 1 or not order[0][0].startswith("{") or order[0][1:] != ("(none)", None):
            print(f"FAIL context without an encounter_key: {order}")
            failures += 1
        else:
            print("ok   context without an encounter_key: no mode and no level order")
        placement = con.execute("select placement_name from aries_metrics.ad_placements_daily where placement = 'main_menu'").fetchall()
        if placement != [("Main menu banner",)]:
            print(f"FAIL deployment catalog: {placement}")
            failures += 1
        else:
            print("ok   deployment catalog: main_menu appears as 'Main menu banner'")
        funnel = con.execute("select installs_reached, cohort_size from aries_metrics.journey_funnel where funnel_id = 'first_clear' and cohort_date = '2026-11-01' and step_index = 1").fetchall()
        if funnel != [(1, 10)]:
            print(f"FAIL deployment journey: {funnel}")
            failures += 1
        else:
            print("ok   deployment journey: first_clear funnel computed, 1 of 10 installs (I3) won in its first session")
        ready = con.execute("select funnel_id, sum(installs_reached), sum(cohort_size) from aries_metrics.journey_funnel where app_id = 'com.example.journey' and funnel_id in ('boot_only', 'boot_or_consent') and step_index = 1 group by funnel_id order by funnel_id").fetchall()
        if ready != [("boot_only", 4, 6), ("boot_or_consent", 5, 6)]:
            print(f"FAIL late consent: {ready}")
            failures += 1
        else:
            print("ok   late consent: game_ready with an alternative event counts P4 (5 of 6); boot load only, 4 of 6; P7 counts once")
        segments = con.execute("select segment, sum(attempts) from aries_metrics.encounter_pacing_daily where encounter = 'pick_1_1' and activity_date = '2026-11-05' group by segment order by segment").fetchall()
        if segments != [("3 / 1", 3), ("4 / 2", 1)]:
            print(f"FAIL two segment keys: {segments}")
            failures += 1
        else:
            print("ok   two segment keys: pick_1_1 split into power 3 with 1 weapon (3 attempts) and power 4 with 2 (1)")
        # The segment and the context come from the same properties, so they must always agree.
        rows = con.execute("select segment, json_extract_string(context, '$.power_level'), json_extract_string(context, '$.equipped_count') from aries_metrics.encounter_attempts where encounter = 'pick_1_1' and app_id = 'com.example.journey'").fetchall()
        wrong = [r for r in rows if r[0] != f"{r[1] or '(none)'} / {r[2] or '(none)'}"]
        if not rows or wrong:
            print(f"FAIL attempt context: {len(rows)} rows, wrong {wrong[:3]}")
            failures += 1
        else:
            print(f"ok   attempt context: {len(rows)} pick_1_1 attempts expose the loadout they were played with")
        gaps = con.execute("select app_id, cast(spend_date as varchar), gap_threshold, gap_status from aries_metrics.telemetry_gaps_daily where spend_date in ('2026-11-02', '2026-11-07') order by app_id").fetchall()
        if gaps != [("com.example.idle", "2026-11-02", 0.2, "ok"), ("com.example.journey", "2026-11-07", 0.5, "gap")]:
            print(f"FAIL telemetry gap threshold: {gaps}")
            failures += 1
        else:
            print("ok   telemetry gap threshold 0.2 for idle: 11-02 (23% of network installs) is ok; journey keeps 0.5 and its gap")
        flagged = con.execute("select cast(install_date as varchar), app_version, suspect_reason from aries_metrics.version_installs_daily "
                              "where app_id = 'com.example.versions' and suspect order by 1, 2").fetchall()
        want = [("2026-11-05", "2.0.0", "below_minimum"), ("2026-11-09", "2.9.0", "reappeared"), ("2026-11-11", "0.1.0", "fallback"),
                ("2026-11-12", "1.9.0", "below_minimum"), ("2026-11-12", "2.0.0", "below_minimum")]
        if flagged != want:
            print(f"FAIL deployment version settings: {flagged}")
            failures += 1
        else:
            print("ok   deployment version settings: min_version 2.1.0 flags every 2.0.0 install, and 2.9.0 is still a reappearance")
        con.close()
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
