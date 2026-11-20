-- Events the collector rejected, with the reason, kept for 30 days for debugging.
CREATE TABLE IF NOT EXISTS aries.rejected_events
(
    received_at  DateTime64(3, 'UTC'),
    app_id       LowCardinality(String),
    event_id     String,
    reason       LowCardinality(String),
    detail       String,
    raw          String CODEC(ZSTD(3))
)
ENGINE = MergeTree
PARTITION BY toYYYYMMDD(received_at)
ORDER BY (app_id, received_at)
TTL toDateTime(received_at) + INTERVAL 30 DAY;
