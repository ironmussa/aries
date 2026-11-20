-- Raw Aries events, one row per accepted event.
CREATE DATABASE IF NOT EXISTS aries;

CREATE TABLE IF NOT EXISTS aries.events
(
    event_id            UUID,
    app_id              LowCardinality(String),
    install_id          String,
    seq                 UInt64,
    event_name          LowCardinality(String),
    spec_version        LowCardinality(String),
    client_ts           DateTime64(3, 'UTC'),
    server_ts           DateTime64(3, 'UTC'),
    session_id          String,
    user_id             String DEFAULT '',
    run_id              String DEFAULT '',
    attempt_id          String DEFAULT '',
    app_version         LowCardinality(String),
    store               LowCardinality(String),
    platform            LowCardinality(String),
    runtime             LowCardinality(String),
    country             LowCardinality(String) DEFAULT '',
    audience            LowCardinality(String),
    consent_analytics   Bool,
    consent_ads         Bool,
    state_entitlements  Array(String) DEFAULT [],
    state_player_level  Nullable(UInt32),
    state_run_number    Nullable(UInt32),
    state_spend_tier    LowCardinality(String) DEFAULT '',
    properties          String CODEC(ZSTD(3)),
    raw                 String CODEC(ZSTD(3)),
    inserted_at         DateTime64(3, 'UTC') DEFAULT now64(3),
    -- ReplacingMergeTree keeps the row with the highest version: this makes the
    -- earliest server_ts win when the same event_id arrives more than once.
    dedup_version       UInt64 MATERIALIZED toUInt64(4102444800000) - toUInt64(toUnixTimestamp64Milli(server_ts))
)
ENGINE = ReplacingMergeTree(dedup_version)
PARTITION BY toYYYYMM(client_ts)
ORDER BY (app_id, install_id, event_id);
