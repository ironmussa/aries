# Design

## Context

- The Capacitor bridge (`bridge/capacitor/src/referrer.ts`) turns the Play referrer into `install_attribution`:
  - `utm_source` becomes `network`, `utm_campaign` becomes `campaign`, and `utm_content` becomes `creative`.
  - `label()` drops any value over 256 characters, so Meta's encrypted `utm_content` is lost as `creative`.
  - The whole referrer (≤ 2048 characters) is sent as `referrer`.
- The SDK sends `referrer` only with ad consent and a `general` audience. The collector also removes it otherwise (`collector/internal/ingest/ingest.go`, `enrich`).
- `acquisition_spend_daily` joins spend (`stg_ad_spend`) to `acquisition_cohorts` on lower-cased network, campaign and creative names. Neither side has ids.
- `fetch_ad_spend.py` writes the Meta network as `facebook` (`ARIES_META_NETWORK`) and reads Insights at ad level, but only the names.

The Meta Install Referrer, from Meta's developer docs ("Understand Facebook App Ads Referral URLs" and "Meta Install Referrer"):

- **Unencrypted parameters.** `utm_source` is `apps.facebook.com` or `apps.instagram.com`, and `utm_campaign` is `fb4a`. Meta says the parameters outside the encrypted data are not guaranteed and should not be used to identify Facebook installs.
- **`utm_content`.** It is a JSON object with `source: {"data": "<hex>", "nonce": "<hex>"}`, plus an app id and a timestamp.
- **Encryption.**
  - AES-256-GCM, through libsodium's `crypto_aead_aes256gcm`.
  - The key is the app's "Install Referrer Decryption Key", under App Dashboard > Settings > Basic > Android: 64 hex characters, which is 32 bytes.
  - The nonce is 12 bytes, in hex.
  - The AAD is empty.
  - Meta's PHP sample passes the hex-decoded `data` directly to libsodium. So `data` is the ciphertext with the 16-byte tag appended, which is also what Go's `cipher.AEAD.Open` expects.
- **Decrypted JSON.** All values are strings: `ad_id`, `adgroup_id`, `adgroup_name`, `campaign_id`, `campaign_name`, `campaign_group_id`, `campaign_group_name`, `account_id` and `ad_objective_name`. Instagram also adds `is_instagram`, `publisher_platform` and `platform_position`.
- **ContentProvider.** The Meta ContentProvider referrer (`com.facebook.katana.provider.InstallReferrerProvider`) carries the same structure.

## Goals / Non-Goals

**Goals:**
- Meta installs match Meta spend in `acquisition_spend_daily`, so `attributed_installs`, `revenue_d7`/`revenue_d30` and ROAS are filled per campaign and ad.
- The decryption key is a deployment secret.
- Every producer that sends the raw referrer benefits: the Capacitor bridge, the Unity SDK and custom producers.

**Non-Goals:**
- Reading the Meta ContentProvider referrer in the bridge. The payload has the same format, so it can be added later without changing the receiver.
- Re-decrypting events stored before the key was configured.
- Attribution windows, view-through rules or deduplication against MMPs. The metrics layer's source precedence still applies.
- Campaign-level Meta attribution for installs without ad consent (see Risks).

## Decisions

1. **Decrypt in the collector**, in a new `internal/metaref` package that uses only the Go standard library (`crypto/aes`, `crypto/cipher`).
   - *Why not the bridge?* The key would ship inside every APK, so it would no longer be a secret.
   - *Why not dbt with ClickHouse's `decrypt('aes-256-gcm', …)`?*
     - DuckDB has no AES, so the local and fixture path could not run it.
     - The key would appear in compiled SQL and in ClickHouse's query log.
     - It only works on stored events, and those keep `referrer` only with ad consent.
   - *Why not a Python step in the metrics job?* It would read raw events from the warehouse and write a per-install mapping back. That adds a new data path for the same consent-limited input.
   - *The collector* sees the referrer once, before the consent rule removes it. It already rewrites events in `enrich`. And its output is plain normalized fields, so dbt, the DuckDB fixtures and every downstream model need nothing Meta-specific.
   - Go is not installed on the development machine, so the package is built and tested in a `golang` Docker container. CI runs the whole collector suite against ClickHouse.

2. **Key configuration.**
   - The key is set in `ARIES_META_INSTALL_REFERRER_KEYS=<app_id>=<64 hex>[,<app_id>=<64 hex>…]`.
   - It is a separate variable from `ARIES_APPS`, so it can be stored as a secret on its own.
   - A malformed value stops the collector at start-up, so a wrong key is caught before any event is lost.
   - A missing value disables decryption.

3. **Field mapping.** Meta's payload uses the legacy Graph API names: the campaign group is a Marketing API campaign, a "campaign" is an ad set, and an "adgroup" is an ad. The mapping is:

   | Aries | Meta Install Referrer |
   |---|---|
   | `campaign` | `campaign_group_name` |
   | `campaign_id` | `campaign_group_id` |
   | `adgroup` | `campaign_name` |
   | `adgroup_id` | `campaign_id` |
   | `creative` | `adgroup_name` |
   | `creative_id` | `adgroup_id` |

   - **Caveat.** Meta's docs do not state this mapping. It follows the Graph API naming: the Ad Set reference types its `ads` edge as `Edge<Adgroup>`, and its `campaign` edge links to `ad-campaign-group`.
   - **Correction (2026-12-29).** `creative_id` first came from `ad_id`, and no install matched its spend. With production data, the payload's `campaign_group_id` and `campaign_id` were the Marketing API's campaign and ad set, but its `ad_id` was unknown to the Marketing API and in no Insights row. `ad_id` is no longer read. Installs already stored are matched by ad set id and ad name (decision 6).
   - **Values.** Values over 256 characters are not set (schema `label`). Fields missing from the payload keep what the producer sent. `network` and `source` are never changed.

4. **Network normalization in dbt, not in events.**
   - A `normalize_network(expr)` macro returns `facebook` for the Meta spellings listed in the spec, and the lower-cased value otherwise.
   - It is applied in `stg_install_attributions` and `stg_ad_spend`.
   - This keeps the event spec's "stored as the provider sends them" rule, and normalizes historic events too.

5. **Ids in the spend seed.**
   - `ad_spend` gets `campaign_id`, `adgroup_id` and `creative_id` as its last three columns, so an old file is the new header minus a suffix. They are optional and not part of the row key.
   - `merge_ad_spend.py` accepts the old 12-column header and the new 15-column one.
   - `fetch_ad_spend.py` asks Meta Insights for `campaign_id,adset_id,ad_id` and Google Ads for `campaign.id, ad_group.id`.
   - `convert_ad_spend.py` fills them when the export has id columns.

6. **The join in `acquisition_spend_daily`.**
   - Spend is grouped by app, day, network, campaign, creative and `creative_id`.
   - **Id match.** A spend row with a `creative_id` takes the cohorts of the same app, day and normalized network with that `creative_id`.
   - **Name match.** A spend row without one takes the cohorts matched by names, as today, except cohorts whose `creative_id` is claimed by an id-matched spend row that day. So no install is counted twice.
   - **Ad set match.** A cohort whose `creative_id` no spend row claims takes the id of the ad with the same ad set id and name that day, when there is exactly one.
   - `acquisition_cohorts` carries `campaign_id` and `creative_id` (`(none)` when missing). They are 1:1 with the names in practice, so the grain is unchanged for the dashboards.

7. **The bridge.**
   - A `utm_content` that parses as Meta's JSON payload (it has `source.data` and `source.nonce`) is not reported as `creative`. It is not a name, and the receiver fills `creative` after decryption.
   - When the referrer is over 2048 characters, the bridge keeps a reduced referrer with only the `utm_*` parameters, if that fits, instead of dropping it.

## Risks / Trade-offs

- **[Installs without ad consent]**
  - The SDK sends `referrer` only with ad consent, so those Meta installs get `network` `facebook` and `campaign` `fb4a`, and no campaign or ad.
  - Sending the encrypted payload in a non-raw field would close this gap, because the decrypted values are campaign-level, like `utm_campaign`. But that is a spec and consent decision, left for a follow-up.
  - Meanwhile, the network-level totals (`acquisition_blended_daily`) count them.
- **[Field mapping not stated by Meta]** Mitigated by matching on `adgroup_id`. Check it against one real decrypted payload, outside the repo, before trusting the campaign and ad set names.
- **[Key rotation]** A rotated key in the Meta dashboard breaks decryption until the variable is updated. The events are still stored, and the collector logs a warning per failed decryption with the app id only.
- **[Seed header change]**
  - Deployments that pass `ARIES_AD_SPEND_CSV` keep working, because the old header is still accepted.
  - Tools that write the seed write the new header.
