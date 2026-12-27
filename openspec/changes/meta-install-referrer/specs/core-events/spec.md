# Spec Delta

## ADDED Requirements

### Requirement: Receiver-filled attribution from an encrypted provider payload
A receiver that holds an app's decryption key for a provider payload carried in `install_attribution.referrer` (the Meta Install Referrer) MAY decrypt it on ingest and set `campaign`, `campaign_id`, `adgroup`, `adgroup_id`, `creative` and `creative_id` from it, replacing what the producer sent in those fields. It SHALL do so before the raw referrer is removed under the ad consent rule, SHALL NOT keep any other decrypted value, SHALL leave `network` and `source` as sent, and SHALL keep the event unchanged when the payload cannot be decrypted. The decryption key SHALL be deployment configuration, never part of an event or of the producer.

#### Scenario: Meta referrer with the app's key
- **WHEN** an `install_attribution` arrives with `referrer` `utm_source=apps.facebook.com&utm_campaign=fb4a&utm_content=...` whose `source.data` decrypts with the configured key to campaign group `Launch`, campaign (ad set) `Broad` and ad `Video A`
- **THEN** the stored event has `campaign` `Launch`, `adgroup` `Broad`, `creative` `Video A` and their ids, and `network` `apps.facebook.com`

#### Scenario: No key or wrong key
- **WHEN** the receiver has no key for the app, or decryption fails its authentication check
- **THEN** the stored event's normalized fields are those the producer sent

#### Scenario: Without ad consent
- **WHEN** a decryptable Meta referrer arrives with `consent.ads` `false`
- **THEN** the stored event has the decrypted campaign fields and no `referrer`
