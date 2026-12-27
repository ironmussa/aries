# Spec Delta

## ADDED Requirements

### Requirement: Network names are normalized
The metrics layer SHALL map the known spellings of one ad network to a single lower-case network name, both for install attribution and for ad spend, so that installs and spend of the same network are grouped together. Meta traffic (`apps.facebook.com`, `apps.instagram.com`, `m.facebook.com`, `l.facebook.com`, `facebook.com`, `instagram.com`, `facebook`, `instagram`, `fb`, `ig`, `meta`, `facebook ads`, `facebook installs`, `instagram installs`, case-insensitive) SHALL be `facebook`. Other networks SHALL be lower-cased only. Raw events are not changed.

#### Scenario: Meta default referrer
- **WHEN** an install's attribution has network `apps.instagram.com`
- **THEN** `install_attribution`, `installs` and `acquisition_cohorts` report network `facebook`

#### Scenario: Unknown network
- **WHEN** an install's attribution has network `TikTok`
- **THEN** it is reported as `tiktok`

### Requirement: Spend is matched to installs by ad id
`acquisition_spend_daily` SHALL attribute to a spend row the install cohorts of the same app, day and network whose `creative_id` equals the spend row's ad id, when the spend row has one. Spend rows without an ad id SHALL match by lower-cased campaign and creative names, as before. An install cohort SHALL be counted for at most one spend row of a day.

#### Scenario: Meta campaign renamed
- **WHEN** spend for ad id `9000000000001` is reported under campaign name `Launch BR v2` and an install's decrypted Meta referrer has ad id `9000000000001` and campaign name `Launch BR`
- **THEN** the spend row has that install in `attributed_installs` and its revenue in `revenue_d7`

#### Scenario: Spend without ids
- **WHEN** a spend row imported from a CSV has no ad id
- **THEN** it matches installs by campaign and creative names, as before
