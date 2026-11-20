-- Live counters: events and rejections per minute, kept up to date by ClickHouse on every
-- insert (materialized views), so "is data arriving?" is answered in seconds instead of
-- waiting for the metrics refresh. They hold no identifiers, so read-only users may see them.
-- Counts are of inserts: a duplicate that reached aries.events before deduplication counts
-- twice. Use them to monitor arrival, not for metrics.

CREATE TABLE IF NOT EXISTS aries.live_event_counts
(
    minute       DateTime('UTC'),
    app_id       LowCardinality(String),
    app_version  LowCardinality(String),
    event_name   LowCardinality(String),
    events       UInt64
)
ENGINE = SummingMergeTree
ORDER BY (app_id, minute, app_version, event_name)
TTL minute + INTERVAL 30 DAY;

CREATE TABLE IF NOT EXISTS aries.live_rejection_counts
(
    minute    DateTime('UTC'),
    app_id    LowCardinality(String),
    reason    LowCardinality(String),
    rejected  UInt64
)
ENGINE = SummingMergeTree
ORDER BY (app_id, minute, reason)
TTL minute + INTERVAL 30 DAY;

-- Backfill the last 30 days, then count new inserts.
INSERT INTO aries.live_event_counts
SELECT toStartOfMinute(server_ts), app_id, app_version, event_name, count()
FROM aries.events WHERE server_ts >= now() - INTERVAL 30 DAY
GROUP BY 1, 2, 3, 4;

INSERT INTO aries.live_rejection_counts
SELECT toStartOfMinute(received_at), app_id, reason, count()
FROM aries.rejected_events WHERE received_at >= now() - INTERVAL 30 DAY
GROUP BY 1, 2, 3;

CREATE MATERIALIZED VIEW IF NOT EXISTS aries.live_event_counts_mv TO aries.live_event_counts AS
SELECT toStartOfMinute(server_ts) AS minute, app_id, app_version, event_name, count() AS events
FROM aries.events
GROUP BY minute, app_id, app_version, event_name;

CREATE MATERIALIZED VIEW IF NOT EXISTS aries.live_rejection_counts_mv TO aries.live_rejection_counts AS
SELECT toStartOfMinute(received_at) AS minute, app_id, reason, count() AS rejected
FROM aries.rejected_events
GROUP BY minute, app_id, reason;
