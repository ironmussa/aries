# Proposal

## Why

When an install comes from a Meta ad (Facebook or Instagram), the Play Install Referrer that Meta sets has `utm_source=apps.facebook.com` or `apps.instagram.com` and `utm_campaign=fb4a`. The real campaign, ad set and ad are encrypted inside `utm_content`. The ad spend read from the Marketing API uses `network=facebook` and the real names. Because of that, `acquisition_spend_daily` never matches a Meta install: `attributed_installs` stays at 0, and Meta campaigns have no D7/D30 revenue and no ROAS (issue #27).

## What Changes

- **Network normalization (metrics layer).** The metrics layer maps the known spellings of Meta traffic to the network `facebook`, on both the attribution side and the spend side. The spellings include `apps.facebook.com`, `apps.instagram.com`, `m.facebook.com`, `instagram`, `meta` and the MMP labels. Raw events keep what the provider sent.
- **Meta Install Referrer decryption (collector).** When the collector holds an app's Meta "Install Referrer Decryption Key", it decrypts the AES-256-GCM `utm_content.source` of an `install_attribution` referrer. It then fills `campaign`/`campaign_id`, `adgroup`/`adgroup_id` and `creative`/`creative_id` with the real Meta campaign, ad set and ad. This happens before the consent rule removes the raw `referrer`. The key is a deployment secret (`ARIES_META_INSTALL_REFERRER_KEYS`), never stored in the repo.
- **Ids in the spend.** The `ad_spend` seed gets optional `campaign_id`, `adgroup_id` and `creative_id` columns. `fetch_ad_spend` reads them from Meta Insights (`campaign_id`, `adset_id`, `ad_id`) and from Google Ads (`campaign.id`, `ad_group.id`). Spend CSVs with the old header are still accepted.
- **Match by id.** `acquisition_spend_daily` matches spend to install cohorts by network and ad id (`creative_id`) when the spend row has an ad id. It falls back to the current lower-cased names otherwise. `acquisition_cohorts` gets `campaign_id` and `creative_id`, and `install_attribution` exposes `adgroup_id` and `creative_id`.
- **Bridge.** The Capacitor bridge no longer reports an opaque Meta payload as a name. When the full referrer is over the 2048-character limit, it keeps the `utm_*` parameters, so the encrypted `utm_content` still reaches the collector.
- **Spec.** `core-events.md` documents the Meta Install Referrer mapping and that a receiver MAY fill the normalized fields from a payload it can decrypt.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `core-events`: the normalized attribution fields MAY be filled by a receiver from a provider payload it can decrypt (the Meta Install Referrer), with the documented field mapping.
- `metrics-layer`: network names are normalized for attribution and spend, and spend is matched to installs by ad id before names.

## Impact

- **Collector (Go):**
  - New `internal/metaref` package (AES-256-GCM, standard library only).
  - New environment variable `ARIES_META_INSTALL_REFERRER_KEYS`.
  - The ingest `enrich` step changes.
  - Go is not installed on the development machine. It is built and tested in a `golang` Docker container, and CI runs the full suite.
- **Metrics (dbt):**
  - New `normalize_network` macro, used by `stg_install_attributions` and `stg_ad_spend`.
  - New columns in `install_attribution`, `acquisition_cohorts` and the `ad_spend` seed, and a new join in `acquisition_spend_daily`.
  - Fixtures and expected values change.
- **Ad spend tools:** `fetch_ad_spend.py`, `merge_ad_spend.py`, `convert_ad_spend.py` and their tests.
- **Bridge:** `bridge/capacitor/src/referrer.ts` and its tests.
- **Spec:** `spec/v0.1/core-events.md`. No schema change: the id fields already exist.
- **Privacy:**
  - Only campaign-level values are derived from the referrer. These are the same kind of value as `utm_campaign`, which is already kept without ad consent.
  - The raw referrer is still removed without ad consent. The SDK sends it only with ad consent, so installs without ad consent get the normalized network but not the Meta campaign. This is a known limitation, recorded in the design.
