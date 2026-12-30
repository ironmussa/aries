"""Generates the shared metrics fixture: metrics/fixtures/events.jsonl.

The fixture is small and hand-designed so every canonical metric can be computed by
hand. The expected values are in expected.yml; README.md explains the scenario.

Usage: python fixtures/generate.py [--broken]
  --broken  also write events_broken.jsonl with deliberate data-quality problems.
"""

import hashlib
import json
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).parent
APP = "com.example.idle"
JOURNEY_APP = "com.example.journey"
VERSIONS_APP = "com.example.versions"
DAY0 = datetime(2026, 11, 1, 10, 0, tzinfo=timezone.utc)


def ms(dt: datetime) -> int:
    return int(dt.timestamp() * 1000)


class Install:
    """Produces the events of one install, with a continuous seq unless told to skip."""

    def __init__(self, install_id: str, events: list, app: str = APP, version: str = "1.4.2", country: str = "CO", device: dict | None = None):
        self.id = install_id
        self.app = app
        self.version = version
        self.country = country
        self.device = device or {}
        self.events = events
        self.seq = 0
        self.session_id = None
        self.attempt = None
        self.n = 0

    def emit(self, name, at, props, *, consent=True, skip_seq=0):
        self.seq += 1 + skip_seq
        self.n += 1
        identity = {"install_id": self.id, "session_id": self.session_id or f"{self.id}-s0"}
        if self.attempt:
            identity["attempt_id"] = self.attempt
        event = {
            "spec_version": "0.1",
            "event_id": str(uuid.UUID(int=(ms(at) << 80) | (0x7 << 76) | (0x8 << 60) | (int(hashlib.sha256(f"{self.id}/{self.n}".encode()).hexdigest()[:15], 16)))),
            "event_name": name,
            "seq": self.seq,
            "time": {"client_ts": ms(at), "server_ts": ms(at) + 1000},
            "identity": identity,
            "app": {"app_id": self.app, "app_version": self.version, "store": "google_play", "sdk": {"name": "aries-js", "version": "0.1.0"}},
            "device": {"platform": "android", "runtime": "webview", **self.device},
            "privacy": {"audience": "general", "consent": {"analytics": consent, "ads": False}},
            "geo": {"country": self.country} if self.country else {},
            "state": {"spend_tier": "none"},
            "properties": props,
        }
        self.events.append(event)
        return event

    def session_start(self, at, first_open=False, consent=True):
        self.session_id = f"{self.id}-s{at.strftime('%m%d%H%M')}"
        self.emit("session_start", at, {"first_open": first_open}, consent=consent)

    def session_end(self, at, duration_s, recovered=False):
        props = {"duration_ms": duration_s * 1000}
        if recovered:
            props["recovered"] = True
        self.emit("session_end", at, props)

    def session_pause(self, at, duration_s):
        self.emit("session_pause", at, {"duration_ms": duration_s * 1000})

    def session(self, day, duration_s=30, first_open=False, recovered=False, hour=0):
        at = DAY0 + timedelta(days=day, hours=hour)
        self.session_start(at, first_open)
        self.session_end(at + timedelta(seconds=duration_s), duration_s, recovered)

    def attempt_run(self, day, completions, results=None, context=None, start_minute=5):
        for i, c in enumerate(completions):
            at = DAY0 + timedelta(days=day, minutes=start_minute + 2 * i)
            self.attempt = f"{self.id}-a{day}-{i}"
            self.emit("attempt_start", at, {"context": context} if context else {})
            result = results[i] if results else "timeout"
            self.emit("attempt_end", at + timedelta(seconds=90), {"result": result, "duration_ms": 90000, "completion": c, "context": context} if context else {"result": result, "duration_ms": 90000, "completion": c})
            self.attempt = None


def build(broken: bool = False) -> list:
    events = []
    installs = {}

    def make(name):
        installs[name] = Install(f"inst-{name}", events)
        return installs[name]

    # Cohort 2026-11-01: ten installs. Return days give D1 = 4/10, D3 = 2/10, D7 = 2/10.
    returns = {"I1": [1, 3, 7], "I2": [1, 3], "I3": [1], "I4": [1, 7]}
    durations = {"I1": 60, "I2": 300, "I3": 120, "I4": 180}
    for i in range(1, 11):
        name = f"I{i}"
        inst = make(name)
        inst.session(0, durations.get(name, 30), first_open=True, recovered=(name == "I2"))
        if name == "I1":
            inst.session(0, 90, hour=6)  # a second session the same day

    # Onboarding, cohort 11-01: 10 reach step 1, 8 step 2, 5 step 3 (I5 skips it), 4 step 4.
    steps = ["intro", "first_shot", "first_merge", "first_upgrade"]
    reach = {1: range(1, 11), 2: range(1, 9), 3: range(1, 6), 4: range(1, 5)}
    for step, members in reach.items():
        for i in members:
            status = "skip" if (step == 3 and i == 5) else "complete"
            installs[f"I{i}"].emit("onboarding_step", DAY0 + timedelta(minutes=1, seconds=step), {"funnel_id": "tutorial", "step_index": step, "step_name": steps[step - 1], "status": status})

    # Install attribution on day 0 (consent.ads is false, so no raw referrer or click id):
    # I1 Play referrer; I2 Play referrer and AppsFlyer, which disagree (the MMP wins);
    # I3 explicitly organic. I4 is attributed late (day 7); I5-I10 never are (unknown).
    at = DAY0 + timedelta(minutes=2)
    installs["I1"].emit("install_attribution", at, {"source": "play_referrer", "network": "google", "medium": "cpc", "campaign": "launch_us"})
    installs["I2"].emit("install_attribution", at, {"source": "play_referrer", "network": "google", "medium": "cpc", "campaign": "launch_us"})
    installs["I2"].emit("install_attribution", at + timedelta(minutes=1), {"source": "mmp", "provider": "appsflyer", "network": "meta", "campaign": "meta_launch"})
    installs["I3"].emit("install_attribution", at, {"source": "organic", "network": "google-play", "medium": "organic"})

    # Attempts on day 0. With N = 5, I1 is stalled at stage 3; I2 improved; I3 has too few attempts.
    stage3 = {"stage": 3}
    installs["I1"].attempt_run(0, [0.5, 0.6, 0.7, 0.65, 0.7, 0.6, 0.68, 0.7], context=stage3)
    installs["I2"].attempt_run(0, [0.5, 0.6, 0.55, 0.58, 0.6, 0.62, 0.59], results=["timeout"] * 6 + ["quit"], context=stage3)
    installs["I3"].attempt_run(0, [0.3, 0.4, 0.5, 0.6], results=["win"] * 4, context=stage3, start_minute=40)

    # Ads on day 0: rewarded and interstitial impressions per install, plus one banner (excluded from fatigue).
    impressions = {"I1": 1, "I2": 2, "I3": 4, "I4": 4, "I5": 5}
    for name, count in impressions.items():
        for k in range(count):
            fmt = "rewarded" if k % 2 == 0 else "interstitial"
            placement = "rv_offline_x2" if fmt == "rewarded" else "interstitial_round_end"
            installs[name].emit("ad_impression", DAY0 + timedelta(hours=1, minutes=k), {"format": fmt, "placement": placement, "network": "applovin", "revenue": 0.01, "revenue_currency": "USD", "revenue_precision": "estimated"})
    installs["I6"].emit("ad_impression", DAY0 + timedelta(hours=1), {"format": "banner", "placement": "main_menu", "network": "admob", "revenue": 0.001, "revenue_currency": "USD", "revenue_precision": "estimated"})

    # Purchases on day 0: server-validated USD, local BRL (fx 0.2), and unvalidated (excluded).
    installs["I1"].emit("purchase", DAY0 + timedelta(hours=2), {"product_id": "bundle_499", "product_type": "consumable", "price_micros": 4990000, "currency": "USD", "transaction_ref": "GPA.1", "validation": "server"})
    installs["I2"].emit("purchase", DAY0 + timedelta(hours=2), {"product_id": "gems_1990_brl", "product_type": "consumable", "price_micros": 19900000, "currency": "BRL", "transaction_ref": "GPA.2", "validation": "local"})
    installs["I3"].emit("purchase", DAY0 + timedelta(hours=2), {"product_id": "starter_099", "product_type": "consumable", "price_micros": 990000, "currency": "USD", "transaction_ref": "GPA.3", "validation": "none"})
    # A merge on day 0, to exercise item catalogs.
    for item, direction in [("gun_t3", "consume"), ("gun_t3", "consume"), ("gun_t4", "gain")]:
        installs["I1"].emit("item_change", DAY0 + timedelta(hours=3), {"item_id": item, "item_type": "weapon", "direction": direction, "quantity": 1, "reason": "merge", "transaction_id": "tx-1"})

    # Event loss: I3 skips two sequence numbers on day 0.
    installs["I3"].emit("milestone", DAY0 + timedelta(hours=4), {"milestone_type": "player_level", "value": 2}, skip_seq=2)

    # Return sessions of cohort 11-01.
    for name, days in returns.items():
        for d in days:
            installs[name].session(d, 45)

    # Cohort 2026-11-02: five installs; J1 returns on D1.
    for j in range(1, 6):
        inst = make(f"J{j}")
        inst.session(1, 30, first_open=True)
    for step, count in {1: 5, 2: 5, 3: 2, 4: 1}.items():
        for j in range(1, count + 1):
            installs[f"J{j}"].emit("onboarding_step", DAY0 + timedelta(days=1, minutes=1, seconds=step), {"funnel_id": "tutorial", "step_index": step, "step_name": steps[step - 1], "status": "complete"})
    installs["J1"].session(2, 45)
    # Cohort 11-02 attribution: J1 from a web landing page (other); J2 organic and other (other wins).
    at = DAY0 + timedelta(days=1, minutes=2)
    installs["J1"].emit("install_attribution", at, {"source": "other", "source_detail": "landing_page_utm", "network": "tiktok", "campaign": "spring_promo"})
    installs["J2"].emit("install_attribution", at, {"source": "organic", "network": "google-play", "medium": "organic"})
    installs["J2"].emit("install_attribution", at + timedelta(minutes=1), {"source": "other", "source_detail": "landing_page_utm", "network": "tiktok", "campaign": "spring_promo"})
    # J3 comes from a Meta ad: Meta's default Play referrer (utm_source apps.facebook.com,
    # utm_campaign fb4a) with the campaign, ad set and ad the collector decrypted from its
    # utm_content. The spend for that ad id (seed ad_spend) is under a renamed campaign, so it
    # matches by id only. J3 then earns 0.03 USD from one rewarded ad.
    installs["J3"].emit("install_attribution", at, {"source": "play_referrer", "network": "apps.facebook.com", "campaign": "Meta Launch", "campaign_id": "120200000000001", "adgroup": "Broad BR", "adgroup_id": "120200000000002", "creative": "Video M", "creative_id": "120200000000003"})
    installs["J3"].emit("ad_impression", at + timedelta(minutes=1), {"format": "rewarded", "placement": "rv_offline_x2", "network": "applovin", "revenue": 0.03, "revenue_currency": "USD", "revenue_precision": "estimated"})
    # J4 comes from an ad of the same ad set on Instagram, stored by an older collector: its
    # creative_id is an id the spend does not have, so it matches by ad set id and ad name.
    installs["J4"].emit("install_attribution", at, {"source": "play_referrer", "network": "apps.instagram.com", "campaign": "Meta Launch", "campaign_id": "120200000000001", "adgroup": "Broad BR", "adgroup_id": "120200000000002", "creative": "Video M v2", "creative_id": "120299999999999"})
    # Late attribution on day 7: I4 (active that day) is attributed; I1 gets a second Play
    # referrer, which loses to its earlier one.
    late = DAY0 + timedelta(days=7, minutes=5)
    installs["I4"].emit("install_attribution", late, {"source": "play_referrer", "network": "google", "medium": "cpc", "campaign": "launch_us"})
    installs["I1"].emit("install_attribution", late, {"source": "play_referrer", "network": "google", "medium": "cpc", "campaign": "launch_us_retarget"})

    # K1: its first-open session was lost, so the install is inferred from its first event on 11-03.
    k1 = make("K1")
    k1.seq = 2  # events 1 and 2 never arrived
    k1.session_id = "inst-K1-lost"
    k1.emit("milestone", DAY0 + timedelta(days=2), {"milestone_type": "player_level", "value": 3})
    k1.session(3, 45)

    journey(events)
    versions(events)

    if broken:
        # An attempt_end with no attempt_start, and an event without server_ts.
        orphan = installs["I4"]
        orphan.attempt = "inst-I4-orphan"
        orphan.emit("attempt_end", DAY0 + timedelta(hours=5), {"result": "fail", "duration_ms": 1000})
        orphan.attempt = None
        e = orphan.emit("milestone", DAY0 + timedelta(hours=5, minutes=1), {"milestone_type": "player_level", "value": 4})
        del e["time"]["server_ts"]

    events.sort(key=lambda e: (e["identity"]["install_id"], e["seq"]))
    return events


def journey(events: list):
    """A second app whose first sessions exercise the journey funnel, encounter pacing and
    economy flows (cohort 2026-11-05, days the first app leaves empty). Its funnel mirrors
    an idle shooter's opening loop: game ready, Pick entry, Pick clear, second weapon equipped,
    and the first merge as a follow-on milestone."""
    t0 = DAY0 + timedelta(days=4)  # 2026-11-05 10:00 UTC

    def at(s, day=0):
        return t0 + timedelta(days=day, seconds=s)

    def boot(inst, s):
        inst.emit("tech.load", at(s), {"phase": "boot", "duration_ms": 1500})

    def pick(inst, start, end=None, result="win", completion=None, day=0, attempt=1, weapons=1, level="pick_1_1", mode="pick", power=3, **extra):
        # The context also says how many weapons were equipped (the pacing segment), and extra
        # keys such as entry_type or resumed (pacing exclusions); encounters group by level only.
        inst.attempt = f"{inst.id}-{mode}-{day}-{start}"
        context = {"level": level, "mode": mode, "equipped_count": weapons, "power_level": power, **extra}
        inst.emit("attempt_start", at(start, day), {"context": {**context, "attempt": attempt}})
        if end is not None:
            props = {"result": result, "duration_ms": (end - start) * 1000, "context": context}
            if completion is not None:
                props["completion"] = completion
            inst.emit("attempt_end", at(end, day), props)
        inst.attempt = None

    def equip(inst, s, count):
        inst.emit("custom.item_equip", at(s), {"item_kind": "guns", "item_id": "3", "slot": count - 1, "equipped_count": count})

    def merge(inst, s, day=0):
        for item, direction in [("guns:2", "consume"), ("guns:2", "consume"), ("guns:3", "gain")]:
            inst.emit("item_change", at(s, day), {"item_id": item, "item_type": "guns", "direction": direction, "quantity": 1, "reason": "merge", "transaction_id": f"{inst.id}-m{day}-{s}"})

    def currency(inst, s, currency_id, direction, amount, balance, reason):
        inst.emit("currency_change", at(s), {"currency_id": currency_id, "direction": direction, "amount": amount, "balance_after": balance, "reason": reason})

    def campaign(inst, s, name, **props):
        inst.emit(f"custom.{name}", at(s), {"campaign_id": "weekly_event_t1", "activity_mode": "mine", **props})

    def ad(inst, s, offered=True, rewarded=False):
        place = "double_reward"
        if offered:
            inst.emit("ad_offer", at(s - 5), {"placement": place, "format": "rewarded", "accepted": True})
        # The ad network confirms the ad on screen (game_config.ad_show_event).
        inst.emit("custom.ad_show", at(s), {"placement": place, "ad_format": "rewarded"})
        inst.emit("ad_impression", at(s), {"format": "rewarded", "placement": place, "network": "applovin", "revenue": 0.02, "revenue_currency": "USD", "revenue_precision": "estimated"})
        if rewarded:
            inst.emit("ad_reward", at(s + 1), {"placement": place, "verification": "client"})
            # The game confirms it gave the reward (game_config.ad_grant_event).
            inst.emit("custom.reward_claim", at(s + 2), {"placement": place, "success": 1})

    # P3 installed the next release (1.5.0), for the comparisons by version. P5 plays from Germany
    # on a low-end phone; the others from Colombia on a mid-range one (first-session diagnostics).
    phone = {"model": "SM-A556E", "os_version": "15"}
    low_end = {"model": "SM-A055F", "os_version": "14"}
    p = {n: Install(f"inst-P{n}", events, JOURNEY_APP, version="1.5.0" if n == 3 else "1.4.2",
                    country="DE" if n == 5 else "CO", device=low_end if n == 5 else phone) for n in range(1, 7)}

    # P1 completes the loop in order, then merges (follow-on). Returns on D1 and D3.
    p[1].session_start(at(0), first_open=True)
    boot(p[1], 5)
    # P1 and P2 come from the same Play campaign with different creatives; the rest are unknown.
    p[1].emit("install_attribution", at(2), {"source": "play_referrer", "network": "google", "medium": "cpc", "campaign": "dvb_launch", "creative": "video_a"})
    # The game's report of each attribution lookup (game_config.attribution_status_event).
    p[1].emit("custom.referrer_status", at(3), {"status": "tagged", "has_campaign": True})
    pick(p[1], 60, 150)
    currency(p[1], 160, "gold", "gain", 100, 100, "combat")
    currency(p[1], 170, "gold", "spend", 60, 40, "run_upgrade")
    # A minute of frame-rate sampling (tech.performance): smooth.
    p[1].emit("tech.performance", at(200), {"window_ms": 60000, "fps_p50": 58, "fps_p5": 31})
    equip(p[1], 300, 2)
    merge(p[1], 400)
    # P1 sees the shop offer with that product, then buys it (an offer conversion).
    p[1].emit("offer_shown", at(401), {"offer_id": "panel-shop", "product_ids": ["gems_990_brl", "vip_pass"], "trigger": "player"})
    # A purchase in BRL on 11-05: the only BRL rate is 11-01's (0.2), the latest before it.
    p[1].emit("purchase", at(405), {"product_id": "gems_990_brl", "product_type": "consumable", "price_micros": 9900000, "currency": "BRL", "transaction_ref": "GPA.P1", "validation": "local"})
    # A live event (a weekly event) the same day: P1 sees it, opens it, finishes a run and its goal.
    campaign(p[1], 410, "campaign_shown", remaining_seconds=86400)
    campaign(p[1], 415, "campaign_open", remaining_seconds=86395)
    pick(p[1], 420, 470, level="mine_1_1", mode="mine", weapons=2, campaign_id="weekly_event_t1", campaign_week=1)
    campaign(p[1], 475, "event_goal_complete", campaign_week=1, value=10)
    ad(p[1], 480, rewarded=True)  # the session ends 20 s later: a post-ad exit
    p[1].session_pause(at(485), 485)  # the ad sends the app to the background: neither the exit nor extra play time
    p[1].session_end(at(500), 500)
    # D1: an instant sweep of a cleared Adventure stage (excluded from pacing).
    p[1].session_start(at(0, day=1))
    pick(p[1], 5, 5, day=1, weapons=2, level="adventure_1_1", mode="adventure", entry_type="sweep")
    # A boss whose first rounds the game marks resumed=true by mistake: P1's first try (a failure)
    # and P4's are excluded, so 2 of its 3 first attempts are (dq_first_attempts_excluded warns).
    pick(p[1], 10, 20, result="fail", day=1, weapons=2, level="boss_1_1", mode="boss", resumed=True)
    pick(p[1], 25, 40, day=1, attempt=2, weapons=2, level="boss_1_1", mode="boss")
    p[1].session_end(at(45, day=1), 45)
    p[1].session(3 + 4, 45)

    # P2 times out once (60% done), clears on the second try, but equips only one weapon.
    p[2].session_start(at(0), first_open=True)
    boot(p[2], 10)
    p[2].emit("install_attribution", at(2), {"source": "play_referrer", "network": "google", "medium": "cpc", "campaign": "dvb_launch", "creative": "video_b"})
    p[2].emit("custom.referrer_status", at(3), {"status": "tagged", "has_campaign": True})
    pick(p[2], 100, 190, result="timeout", completion=0.6)
    pick(p[2], 200, 260, attempt=2, weapons=2, power=4)
    # A stuttering window in the boss scene of Pick. The event itself carries no device model or
    # OS version: tech_by_device takes them from the session's session_start.
    w = p[2].emit("tech.performance", at(250), {"window_ms": 60000, "fps_p50": 45, "fps_p5": 15, "context": {"scene": "boss", "mode": "pick"}})
    for key in ("model", "os_version"):
        del w["device"][key]
    p[2].emit("custom.game_error", at(270), {"error_code": "uncaught_error"})  # an error after start-up (game_config.error_event)
    currency(p[2], 265, "gold", "gain", 50, 50, "combat")
    currency(p[2], 266, "gems", "gain", 5, 5, "pick_clear")
    equip(p[2], 300, 1)
    # P2 opens the event and starts a run that never ends.
    campaign(p[2], 310, "campaign_shown", remaining_seconds=86000)
    campaign(p[2], 315, "campaign_open", remaining_seconds=85995)
    pick(p[2], 320, level="mine_1_1", mode="mine", campaign_id="weekly_event_t1", campaign_week=1)
    # A first request fails to load (game_config.ad_failure_event, with MAX's error code).
    p[2].emit("custom.ad_failure", at(324), {"placement": "double_reward", "ad_format": "rewarded", "failure_reason": "load_failed", "error_code": -1009})
    ad(p[2], 330)  # no verified reward; the session ends 70 s later: stayed
    p[2].emit("custom.reward_claim", at(332), {"placement": "double_reward", "success": 0})  # a failed grant: not counted
    p[2].emit("offer_shown", at(335), {"offer_id": "panel-shop", "product_ids": ["gems_990_brl", "vip_pass"], "trigger": "player"})  # sees it, buys nothing
    p[2].session_end(at(400), 400)
    # P2 merges for the first time on D2: too late for the follow-on milestone by D1.
    p[2].session_start(at(0, day=2))
    merge(p[2], 30, day=2)
    p[2].session_end(at(60, day=2), 60)

    # P3 equips a second weapon and merges before entering Pick (out of order), then the app is
    # killed mid-Pick: the attempt has no end (unknown outcome) and the session no end.
    p[3].session_start(at(0), first_open=True)
    boot(p[3], 5)
    equip(p[3], 30, 2)
    merge(p[3], 40)
    pick(p[3], 60)
    p[3].emit("tech.performance", at(65), {"window_ms": 60000, "fps_p50": 40, "fps_p5": 12})  # visible stutter
    campaign(p[3], 70, "campaign_shown", remaining_seconds=86300)  # sees the event only
    # A tap while the ad is not ready yet, with no error code.
    p[3].emit("custom.ad_failure", at(73), {"placement": "double_reward", "ad_format": "rewarded", "failure_reason": "not_ready"})
    ad(p[3], 75, offered=False)  # nothing observed after it: unknown follow-up
    p[3].emit("offer_shown", at(76), {"offer_id": "popup-vip_pass", "product_ids": ["vip_pass"], "trigger": "player"})

    # P4 reaches game ready, then plays Pick only in its second session, on D1. The game had
    # loaded before P4 granted analytics consent, so readiness arrives as the step's alternative
    # event (custom.ready_after_consent) instead of a measured boot load.
    p[4].session_start(at(0), first_open=True, consent=False)  # consent-exempt, sent before the prompt
    p[4].emit("custom.ready_after_consent", at(20), {"ready": True})
    # P4's lookup times out, then on D1 the referrer comes back empty: unknown, never organic.
    p[4].emit("custom.referrer_status", at(21), {"status": "timeout", "has_campaign": False})
    p[4].session_end(at(60), 60)
    p[4].session_start(at(0, day=1))
    p[4].emit("custom.referrer_status", at(5, day=1), {"status": "empty", "has_campaign": False})
    pick(p[4], 10, 55, day=1, resumed=True)  # resumed after a restart: excluded from pacing
    merge(p[4], 60, day=1)  # its first merge, after the first session: counts by D1, not in it
    pick(p[4], 70, 90, day=1, level="boss_1_1", mode="boss", resumed=True)
    p[4].session_end(at(100, day=1), 100)

    # P5 never reaches game ready: the start-up times out loading assets 12 s in.
    start5 = DAY0 + timedelta(days=4)
    p[5].session_start(start5, first_open=True)
    # The low-end phone stutters through the loading scene before the timeout.
    p[5].emit("tech.performance", start5 + timedelta(seconds=11), {"window_ms": 10000, "fps_p50": 22, "fps_p5": 8, "context": {"scene": "loading"}})
    p[5].emit("custom.game_error", start5 + timedelta(seconds=12), {"error_code": "boot.assets.timeout", "load_ms": 12000})
    p[5].session_end(start5 + timedelta(seconds=15), 15)

    # P6's first-open event was lost: an inferred install, outside the funnel cohort.
    p6 = p[6]
    p6.seq = 1
    p6.session_start(at(30))
    boot(p6, 35)
    pick(p6, 50, 80, level="boss_1_1", mode="boss")  # the boss's only included first attempt on 11-05

    # P7 (release 1.6.0, cohort 2026-11-07) grants analytics consent after the game is ready.
    # The game reports readiness once consent arrives (custom.ready_after_consent), then also
    # sends its boot load: game_ready counts once, at the earliest of its two events.
    p7 = Install("inst-P7", events, JOURNEY_APP, version="1.6.0", device=phone)
    p7.session_start(at(0, day=2), first_open=True, consent=False)  # consent-exempt, sent before the prompt
    p7.emit("custom.ready_after_consent", at(12, day=2), {"ready": True})
    p7.emit("tech.load", at(14, day=2), {"phase": "boot", "duration_ms": 1500})
    # It accepts two rewarded offers and declines one; the ad network cannot be reached for the first
    # (and again on a second tap) and the second times out: 2 requests, 3 failures, nothing shown.
    for s, accepted in ((16, True), (22, True), (26, False)):
        p7.emit("ad_offer", at(s, day=2), {"placement": "double_reward", "format": "rewarded", "accepted": accepted})
    for s, reason in ((17, "max_unreachable"), (18, "max_unreachable"), (24, "load_timeout")):
        p7.emit("custom.ad_failure", at(s, day=2), {"placement": "double_reward", "ad_format": "rewarded", "failure_reason": reason, "error_code": -1000})
    p7.session_end(at(30, day=2), 30)
    # Its second session never ends: 20 s, a minute away, an ad, then it leaves for good. The last
    # session_pause gives its foreground time (140 s, not 20 + 140 nor the 200 s on the clock), and is
    # not activity after the ad.
    p7.session_start(at(600, day=2))
    p7.session_pause(at(620, day=2), 20)
    p7.emit("ad_impression", at(700, day=2), {"format": "interstitial", "placement": "level_end", "network": "applovin"})
    p7.session_pause(at(800, day=2), 140)


def versions(events: list):
    """A third app whose installs exercise the version warnings (version_installs_daily). Its
    game_config row sets fallback_versions 0.1.0;1.0 and min_version 2.0.0. Each install opens the
    game once, on days the first app leaves empty."""
    plan = [  # (install, day after 11-01, version)
        ("V1", 4, "2.0.0"), ("V2", 4, "2.0.0"),  # 11-05: the old release
        ("V3", 5, "2.1.0"), ("V4", 6, "2.1.0"),  # 11-06 and 11-07: the next one
        ("V10", 7, "2.10.0"),                    # 11-08: newer than 2.9.0, although it sorts first as text
        ("V11", 8, "2.9.0"),                     # 11-09: older than the latest, never seen before: reappeared
        ("V6", 10, "0.1.0"), ("V7", 10, "0.1.0"),  # 11-11: a release whose bridge returned no version name
        ("V5", 11, "2.0.0"),                     # 11-12: 2.0.0 again after 7 days without installs: reappeared
        ("V8", 11, "1.9.0"),                     # 11-12: below the minimum
        ("V9", 11, "2.1.0"),                     # 11-12: older than 2.10.0 but installed 5 days ago: a trickle, not flagged
    ]
    for name, day, version in plan:
        # Countries (player_days): V8 never gets one, and V9's first event arrives without it.
        inst = Install(f"inst-{name}", events, VERSIONS_APP, version=version, country="" if name == "V8" else "CO")
        inst.session(day, 30, first_open=True)
        if name == "V9":
            next(e for e in events if e["identity"]["install_id"] == "inst-V9")["geo"] = {}


def main():
    out = HERE / "events.jsonl"
    events = build()
    out.write_text("".join(json.dumps(e, separators=(",", ":"), sort_keys=True) + "\n" for e in events))
    print(f"wrote {len(events)} events to {out}")
    if "--broken" in sys.argv:
        broken = HERE / "events_broken.jsonl"
        events = build(broken=True)
        broken.write_text("".join(json.dumps(e, separators=(",", ":"), sort_keys=True) + "\n" for e in events))
        print(f"wrote {len(events)} events to {broken}")


if __name__ == "__main__":
    main()
