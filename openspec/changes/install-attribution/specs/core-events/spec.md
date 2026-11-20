# Spec Delta

## MODIFIED Requirements

### Requirement: Core primitive set
Version 0.1 SHALL define exactly 9 core primitives and their event names: session (`session_start`, `session_end`), attempt (`attempt_start`, `attempt_end`), economy (`currency_change`, `item_change`), ad (`ad_offer`, `ad_impression`, `ad_reward`), purchase (`offer_shown`, `purchase`), `experiment_exposure`, `milestone`, `onboarding_step` and acquisition (`install_attribution`). Event-specific data SHALL be carried in `properties`.

#### Scenario: Recognised core event
- **WHEN** a receiver gets an event named `milestone`
- **THEN** it validates `properties` against the `milestone` definition

#### Scenario: Primitive not used by a game
- **WHEN** a sandbox game never emits `attempt_start` or `attempt_end`
- **THEN** its other events remain conforming

#### Scenario: Acquisition event recognised
- **WHEN** a receiver gets an event named `install_attribution`
- **THEN** it validates `properties` against the `install_attribution` definition

## ADDED Requirements

### Requirement: Install attribution event
`install_attribution` SHALL record where an install came from, as reported by one provider. It SHALL require `source`, an enum of `play_referrer`, `mmp`, `organic` or `other`, with a required `source_detail` when `source` is `other`. When `source` is `mmp`, `provider` SHALL name the MMP as a code such as `appsflyer` or `adjust`.

#### Scenario: Store referrer
- **WHEN** the game reads the Play Install Referrer of a paid install
- **THEN** it emits `install_attribution` with `source` `play_referrer`

#### Scenario: MMP without provider
- **WHEN** an `install_attribution` event has `source` `mmp` and no `provider`
- **THEN** a receiver rejects it as invalid

#### Scenario: Other source without detail
- **WHEN** an `install_attribution` event has `source` `other` and no `source_detail`
- **THEN** a receiver rejects it as invalid

### Requirement: Normalized attribution fields
`install_attribution` MAY carry these optional strings: `network`, `campaign`, `campaign_id`, `adgroup`, `adgroup_id`, `creative`, `creative_id` and `medium`. It MAY also carry `touch_type` (`click`, `view` or `unknown`), `touch_ts` and `install_begin_ts`, both Unix epoch milliseconds. It SHALL NOT carry any other key except `context`, `referrer` and `click_id`.

#### Scenario: UTM parameters
- **WHEN** a Play referrer reads `utm_source=meta&utm_medium=cpi&utm_campaign=launch_us`
- **THEN** the event carries `network` `meta`, `medium` `cpi` and `campaign` `launch_us`

#### Scenario: Unknown key
- **WHEN** an `install_attribution` event carries a key `cost`
- **THEN** a receiver rejects it as invalid

### Requirement: Organic installs
An install SHALL be reported with `source` `organic` only when the provider states that it was organic, for example when the Play referrer reads `utm_medium=organic` or an MMP reports an organic install. A producer that could not obtain attribution SHALL NOT report the install as organic.

#### Scenario: Organic Play install
- **WHEN** the Play referrer reads `utm_source=google-play&utm_medium=organic`
- **THEN** the event has `source` `organic`

#### Scenario: Referrer unavailable
- **WHEN** the Install Referrer service is unavailable on the device
- **THEN** the producer emits no `install_attribution` with `source` `organic`

### Requirement: Attribution timing and repetition
A producer SHALL emit `install_attribution` at most once per `source` and `provider` for an install, as soon as the data is available and consent allows it. It MAY be later than the first session. A producer SHALL keep attribution data obtained without analytics consent and send it once consent is granted.

#### Scenario: Consent granted later
- **WHEN** the referrer was read during the first session without analytics consent, and consent is granted in the third session
- **THEN** the producer emits `install_attribution` in the third session

#### Scenario: Store referrer and MMP
- **WHEN** an install has both a Play referrer and AppsFlyer conversion data
- **THEN** it emits two `install_attribution` events, one with `source` `play_referrer` and one with `source` `mmp` and `provider` `appsflyer`

#### Scenario: Restart before sending
- **WHEN** the app is restarted after the referrer was read but before the event was created
- **THEN** exactly one `install_attribution` with `source` `play_referrer` is emitted for that install

### Requirement: Raw attribution data needs ad consent
`referrer`, the provider's raw payload as a string of at most 2048 characters, and `click_id`, a click identifier such as `gclid`, SHALL be sent only when `consent.ads` is `true` and `audience` is `general`. A receiver SHALL remove both from any event that does not meet both conditions before storing it. The normalized fields are not affected.

#### Scenario: Raw referrer without ad consent
- **WHEN** an `install_attribution` event with `consent.ads` `false` carries `referrer` and `click_id`
- **THEN** the receiver stores the event without `referrer` and `click_id` and keeps `network` and `campaign`

#### Scenario: Child audience
- **WHEN** an `install_attribution` event with `audience` `child` carries `click_id`
- **THEN** the receiver stores the event without `click_id`, regardless of the consent values

### Requirement: Install attribution is not consent-exempt
`install_attribution` SHALL follow the analytics consent rule: a producer SHALL NOT send it while `consent.analytics` is `false`, and a receiver SHALL drop one that carries `consent.analytics` `false`.

#### Scenario: Analytics consent refused
- **WHEN** a receiver gets an `install_attribution` event with `consent.analytics` `false`
- **THEN** it drops the event
