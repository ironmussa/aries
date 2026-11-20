-- Applied on every migrate run (all statements are idempotent), so roles exist again
-- after a restore: backups contain databases, not access entities.
-- Roles for the three kinds of clients. Users and passwords are created by the
-- deployment and granted one of these roles.
CREATE DATABASE IF NOT EXISTS aries_metrics;

-- The collector: writes raw events and reads them back for deduplication.
CREATE ROLE IF NOT EXISTS aries_writer;
GRANT SELECT, INSERT ON aries.events TO aries_writer;
GRANT INSERT ON aries.rejected_events TO aries_writer;
-- Materialized views run with the inserting user's rights: the live rejection counter reads
-- these three columns (never the payload) when the collector stores a rejection.
GRANT SELECT(received_at, app_id, reason) ON aries.rejected_events TO aries_writer;

-- The dbt job: reads raw events and owns the metrics database.
CREATE ROLE IF NOT EXISTS aries_transformer;
GRANT SELECT ON aries.* TO aries_transformer;
GRANT ALL ON aries_metrics.* TO aries_transformer;

-- Visualization tools: read metric tables only.
CREATE ROLE IF NOT EXISTS aries_reader;
GRANT SELECT ON aries_metrics.* TO aries_reader;
-- Live arrival counters (no identifiers), for monitoring tools and assistants.
GRANT SELECT ON aries.live_event_counts TO aries_reader;
GRANT SELECT ON aries.live_rejection_counts TO aries_reader;
