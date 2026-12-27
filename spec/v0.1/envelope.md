# Aries v0.1: Event envelope

> Draft. Normative source: [`event-envelope` requirements](../../openspec/changes/aries-event-spec-v0-1/specs/event-envelope/spec.md). Machine-readable form: [`schema/envelope.json`](schema/envelope.json).

Every Aries event, core or custom, is a JSON object with the same envelope. Event-specific data goes in `properties`, described in [core-events.md](core-events.md) and [extensibility.md](extensibility.md). Terms are defined in the [glossary](glossary.md).

The key words SHALL, MUST and MAY are used as in RFC 2119.

## Example

An `attempt_end` event from an idle game running in an Android WebView, as sent by the producer:

```jsonc
{
  "spec_version": "0.1",                                // contract version, MAJOR.MINOR
  "event_id": "0193f2a1-7c3e-7a10-8f4e-4e1b2c3d4e5f",   // UUIDv7, unchanged across retries
  "event_name": "attempt_end",
  "seq": 1842,                                          // 1842nd event of this install

  "time": {
    "client_ts": 1763580000123                          // producer clock, epoch ms UTC
                                                        // server_ts is added by the receiver
  },

  "identity": {
    "install_id": "6b0f6a3e-1d4c-4c4f-9a65-2b7d0e9c1a11",
    "session_id": "0193f29e-11aa-7b2c-9d10-77aa55cc0011",
    "user_id": "fb_uid_8K2mQ",                          // optional: account id
    "run_id": "0193e000-0000-7000-8000-000000000003",   // optional: current prestige cycle
    "attempt_id": "0193f2a0-3f00-7c00-8000-00000000a1b2" // required on attempt events
  },

  "app": {
    "app_id": "com.example.duckgame",
    "app_version": "1.4.2",
    "build": "142",                                     // optional
    "store": "google_play",
    "sdk": { "name": "aries-js", "version": "0.1.0" }
  },

  "device": {
    "platform": "android",
    "runtime": "webview",                               // native | webview | browser
    "os_version": "14",                                 // optional
    "model": "SM-A145M",                                // optional
    "locale": "es-CO"                                   // optional, BCP 47
  },

  "privacy": {
    "audience": "general",                              // general | mixed | child
    "consent": { "analytics": true, "ads": false }
  },

  "state": {                                            // optional, standard keys only
    "entitlements": ["remove_ads"],
    "player_level": 12,
    "run_number": 3,
    "spend_tier": "low"
  },

  "properties": {                                       // defined per event
    "result": "timeout",
    "duration_ms": 90000,
    "completion": 0.74,
    "score": 15230
  }
}
```

After the receiver accepts it, the stored event also has `time.server_ts` and `geo.country`.

## Fields

| Field | Type | Required | Rules |
|---|---|---|---|
| `spec_version` | string | yes | `MAJOR.MINOR`. Receivers reject unsupported major versions. |
| `event_id` | string | yes | UUID version 7, created once per event and reused on retries. Receivers store each `event_id` once per install. |
| `event_name` | string | yes | A core event, a `tech.*` module event or a `custom.*` event. |
| `seq` | integer ≥ 1 | yes | Starts at 1 per install and increases by exactly 1 per event created, including events later lost. Persisted across restarts. |
| `time.client_ts` | integer ≥ 0 | yes | Producer clock at creation, Unix epoch milliseconds, UTC. |
| `time.server_ts` | integer | set by receiver | Receiver clock at first receipt. Any producer value is overwritten. |
| `identity.install_id` | string, 1–128 chars | yes | Created on first launch; persists until app data is cleared or the app is reinstalled. |
| `identity.session_id` | string, 1–128 chars | yes | Current session. See [session rules](core-events.md#session). |
| `identity.user_id` | string, 1–128 chars | when known | Account identifier, if the game has accounts. |
| `identity.run_id` | string, 1–128 chars | when active | Current run, if the game has prestige. Changes when a prestige completes. |
| `identity.attempt_id` | string, 1–128 chars | when active | Required on `attempt_start` and `attempt_end`; present on any event created during an attempt. |
| `app.app_id` | string | yes | Store package or bundle identifier. |
| `app.app_version` | string | yes | User-facing version. |
| `app.build` | string | no | Build number. |
| `app.store` | enum | yes | `google_play`, `apple_app_store`, `amazon`, `huawei`, `steam`, `web`, `other` (then `app.store_detail`). |
| `app.sdk.name`, `app.sdk.version` | string | yes | The producer that created the event. |
| `device.platform` | enum | yes | `android`, `ios`, `web`, `windows`, `macos`, `linux`, `console`, `other` (then `device.platform_detail`). |
| `device.runtime` | enum | yes | `native`, `webview`, `browser`. |
| `device.os_version` | string | no | |
| `device.model` | string | no | |
| `device.locale` | string | no | BCP 47 language tag. |
| `device.ad_id` | string | no | Only when `consent.ads` is `true` and `audience` is `general`. Otherwise receivers remove it. |
| `privacy.audience` | enum | yes | `general`, `mixed`, `child`. |
| `privacy.consent.analytics` | boolean | yes | The player's current analytics choice. |
| `privacy.consent.ads` | boolean | yes | The player's current advertising choice. |
| `geo.country` | string | set by receiver | ISO 3166-1 alpha-2, derived from the connection's IP address. |
| `state` | object | no | Player-state snapshot. See below. |
| `properties` | object | yes | Event-specific data. |

No other top-level fields are allowed.

## Privacy rules

- **No network addresses or precise location.** Events never contain IP addresses or geolocation. Receivers may derive `geo.country` from the IP address and must not store the IP address.
- **Advertising identifiers.** Receivers remove `device.ad_id` from any event where `consent.ads` is `false` or `audience` is not `general`.
- **Raw attribution data.** The same condition applies to `properties.referrer` and `properties.click_id` of [`install_attribution`](core-events.md#install_attribution): receivers remove both, and keep the event's normalized fields.
- **Analytics consent.** When `consent.analytics` is `false`, producers send only the consent-exempt events `session_start`, `session_pause`, `session_end` and `purchase`, and receivers drop every other event.

## Player-state snapshot

`state` lets common segmentations (for example, ad revenue of players without `remove_ads`) be answered without joins. It is deliberately small:

| Key | Type | Meaning |
|---|---|---|
| `entitlements` | array of strings | Active permanent entitlements, such as `remove_ads`. |
| `player_level` | integer ≥ 0 | The game's player level, if it has one. |
| `run_number` | integer ≥ 1 | The current run, if the game has prestige. |
| `spend_tier` | enum | Cumulative validated spend in USD: `none` (0), `low` (> 0 and < 5), `mid` (5 to < 50), `high` (50 to < 500), `top` (≥ 500). Purchases with `validation` `none` do not count. |

Currency balances and inventory never appear in `state`. They are reported by `currency_change` and `item_change`.

## Receiver obligations

| Situation | Receiver action |
|---|---|
| Unsupported major `spec_version` | Reject the event. |
| Missing `spec_version`, `privacy` or `identity.install_id` | Reject the event. |
| `event_id` not a UUIDv7 | Reject the event. |
| `time.client_ts` implausibly far from the receiver's clock (the reference collector allows 3 years either way) | May reject the event with `schema_violation`. |
| `event_id` already stored for this install | Count as duplicate; store nothing new. |
| Unknown `event_name` (not core, module or `custom.*`) | Reject the event. |
| Any event received | Set `time.server_ts`; optionally set `geo.country`; never store the IP. |
| `device.ad_id` present without ad consent, or audience not `general` | Remove `device.ad_id` before storing. |
| `install_attribution` with `referrer` or `click_id`, without ad consent or with audience not `general` | Remove both before storing. |
| `consent.analytics` `false` on a non-exempt event | Drop the event. |
| Non-standard key in `state` | Reject the event. |
