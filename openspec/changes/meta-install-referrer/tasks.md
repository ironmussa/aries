# Tasks

## 1. Phase 1: normalize the network and match by id (metrics)

- [x] 1.1 Add the `normalize_network` macro and use it in `stg_install_attributions` and `stg_ad_spend`. Verify with fixture expectations: `apps.facebook.com`, `apps.instagram.com` and `meta` are reported as `facebook`.
- [x] 1.2 Expose `adgroup_id` and `creative_id` in `stg_install_attributions` and `install_attribution`, and add `campaign_id` and `creative_id` to `acquisition_cohorts`. Document them in `schema.yml`.
- [x] 1.3 Add the optional `campaign_id`, `adgroup_id` and `creative_id` columns to the `ad_spend` seed. `merge_ad_spend.py` must accept the old and the new header. Verify: `tools/test_ad_spend.py`.
- [x] 1.4 Read the ids in `fetch_ad_spend.py`: Meta `campaign_id`, `adset_id` and `ad_id`; Google `campaign.id` and `ad_group.id`. Verify: `tools/test_fetch_ad_spend.py`.
- [x] 1.5 Match by `creative_id` in `acquisition_spend_daily`, falling back to names for spend rows without ids, and never count a cohort twice. Verify with a fixture Meta install whose decrypted ids match a spend row with a different campaign name: `attributed_installs` > 0 and `revenue_d7` filled. Then run the full local check: validate, load_fixture, seed, build and check_metrics.

## 2. Phase 2: decrypt the Meta Install Referrer (collector)

- [x] 2.1 Add `internal/metaref`: parse the referrer, decrypt with AES-256-GCM and map the fields as in design decision 3. Verify with unit tests using a key and payload generated in the test: a good payload, a wrong key, a bad nonce, non-Meta referrers, and values over 256 characters.
- [x] 2.2 Parse `ARIES_META_INSTALL_REFERRER_KEYS` in `config`, failing on a malformed value. Verify with config tests.
- [x] 2.3 Call it in `ingest.enrich` before the raw fields are removed. Verify with handler tests: the fields are filled with and without ad consent, and there is no change without a key.
- [x] 2.4 Document the variable in `collector/README.md` and the deploy docs. Build and test in a `golang` Docker container, because Go is not installed locally.
- [x] 2.5 Regenerate the MCP metrics catalog (`npm run generate -w mcp`) for the new columns.

## 3. Phase 3: bridge and spec

- [x] 3.1 In `bridge/capacitor/src/referrer.ts`, do not report Meta's JSON `utm_content` as `creative`, and keep a reduced `utm_*` referrer when the full one is over 2048 characters. Verify: the bridge's npm tests.
- [x] 3.2 Document in `spec/v0.1/core-events.md` the Meta Install Referrer column of the mapping table and the receiver rule. Verify: `node spec/tools/validate.mjs` and the spec's npm tests.

## 4. Left for later

- [ ] 4.1 Check the field mapping (design decision 3) against one real decrypted payload, outside the repo.
- [ ] 4.2 Decide whether Meta installs without ad consent should get campaign-level attribution. That needs the encrypted payload in a non-raw field (see Risks).
- [ ] 4.3 Optionally, read the Meta ContentProvider referrer in the bridge. It has the same payload format.
