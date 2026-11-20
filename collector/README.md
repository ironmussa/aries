# Aries collector

The reference Aries receiver, written in Go. It implements `POST /v1/batch` from the [ingestion protocol](../openspec/changes/reference-implementation-architecture/specs/ingestion-protocol/spec.md), validates events against the [JSON Schemas](../spec/v0.1/schema/), enforces the privacy rules and writes events to ClickHouse.

Status: in development.
