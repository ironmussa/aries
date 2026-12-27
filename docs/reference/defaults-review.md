# Review of the v0.1 proposed defaults

Design decision D13 of `aries-event-spec-v0-1` lists defaults chosen while drafting, to be confirmed or changed before release. This page records the review: the evidence, the decision, and what remains open.

The evidence comes from the hand-designed metrics fixture (164 events), the spec's valid examples and Duck vs Bread's event vocabulary (55 game events, translated by `aries-telemetry.js`). Real device data is not available yet.

| Default | Evidence | Decision |
|---|---|---|
| **Session inactivity timeout: 30 minutes** | It is the default of Firebase/GA4 and most mobile analytics, which keeps Aries sessions comparable with the Firebase figures the shadow run is measured against (task 11.3 of the architecture). Games that need another value declare it in `session_start.inactivity_timeout_s`. | **Confirmed.** Revisit only if the shadow comparison shows a systematic difference in session counts. |
| **Spend tiers: 0, 5, 50 and 500 USD** (`none`, `low`, `mid`, `high`, `top`) | `spend_tier` is used only to segment (it never feeds revenue, which comes from `purchase`). The bands follow the usual one-order-of-magnitude split, and an install moves up only with validated spend. | **Confirmed** as the v0.1 default. A game-specific banding belongs in the metrics layer, from `purchase`, not in events. |
| **Size limits:**<ul><li>16 KB per event</li><li>20 keys per `context`</li><li>64 characters per name</li></ul> | <ul><li>The largest event in the fixture and examples is 940 bytes (median 638), under 6% of the limit.</li><li>The game event with the most fields has 10, and Duck vs Bread's translator puts at most 5 keys in a `context`.</li><li>Its longest custom event name is `custom.spend_virtual_currency`, at 29 characters.</li><li>The limits leave room for heavier genres without allowing unbounded payloads; collectors size batches on them.</li></ul> | **Confirmed.** |
| **Consent-exempt events: `session_start`, `session_pause`, `session_end`, `purchase`** | See below. | **Not confirmed: needs a legal decision.** |

## Consent-exempt events: why this one stays open

The exemption lets producers send these four events while analytics consent is refused. The technical reasons are sound:
- `purchase` keeps revenue reporting complete, and it is close to a record the business must keep anyway.
- The three session events keep DAU and retention from collapsing in regions where many players refuse.

`session_pause` was added after the first review (issue #43). It carries the same data as `session_end`, the session's foreground time, only sooner and possibly several times per session. It therefore depends on the same decision.

The legal position is less clear. Every Aries event carries `identity.install_id`, an identifier stored on the device. In the EEA and the UK, storing and reading such an identifier is generally subject to consent (ePrivacy Directive, Article 5(3)) unless it is strictly necessary for the service the player asked for. Counting sessions is not obviously strictly necessary. A purchase record is more defensible.

Options, from least to most data:

1. Exempt only `purchase`.
2. Exempt sessions only without a persistent identifier: a per-session random id, so the counts are not tied to the install. This loses retention for players who refuse.
3. Keep all four, as v0.1 does now.

**Recommendation:** have privacy counsel choose before 1.0. Until then the spec keeps v0.1's list, and this page records the question.

The choice is cheap to change either way:
- In the SDK, the exempt list is one constant (`CONSENT_EXEMPT_EVENTS`).
- In the collector, dropping exempt events would be a small policy check next to the existing consent rule.

Neither is configurable today.

The Aries bridge's TCF reading never grants consent by default where TCF applies. That limits what reaches the exemption in the EEA to what the exemption itself allows.
