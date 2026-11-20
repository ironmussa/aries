# Spec Delta

## Purpose

Defines the HTTP contract between Aries producers and receivers, so that any conforming SDK can deliver events to any conforming collector and both sides agree on limits, authentication, per-event outcomes and retry behavior.

## ADDED Requirements

### Requirement: Batch endpoint
A receiver SHALL accept event batches at `POST /v1/batch` with a JSON body containing `sent_at` (Unix epoch milliseconds from the producer's clock) and `events` (an array of Aries events). The `/v1` path segment identifies the protocol version, independently of the event `spec_version`.

#### Scenario: Valid batch
- **WHEN** a producer posts a batch of 50 valid events to `/v1/batch`
- **THEN** the receiver responds 200 and reports 50 accepted events

#### Scenario: Unparseable body
- **WHEN** the request body is not valid JSON or has no `events` array
- **THEN** the receiver responds 400 with reason `invalid_batch` and stores nothing

### Requirement: Compression
A receiver SHALL accept request bodies sent with `Content-Encoding: gzip` and uncompressed bodies. Producers SHALL compress batches with gzip when the runtime allows it.

#### Scenario: Compressed batch
- **WHEN** a producer sends a gzip-compressed batch with `Content-Encoding: gzip`
- **THEN** the receiver decompresses it and processes the events normally

### Requirement: Batch limits
A batch SHALL contain at most 500 events and at most 1 MB of uncompressed JSON. A receiver SHALL reject a larger batch as a whole with status 413 and store none of its events.

#### Scenario: Too many events
- **WHEN** a producer sends a batch with 800 events
- **THEN** the receiver responds 413 and stores none of them

### Requirement: App identification
Every request SHALL identify its app with a public app key in the `X-Aries-App-Key` header. A receiver SHALL respond 401 to requests with a missing or unknown key, and SHALL reject individual events whose `app.app_id` does not match the app registered for that key, with reason `app_mismatch`.

#### Scenario: Unknown key
- **WHEN** a request carries an app key the receiver does not know
- **THEN** the receiver responds 401 and stores nothing

#### Scenario: Event from another app
- **WHEN** a batch sent with Duck vs Bread's key contains an event whose `app.app_id` names a different app
- **THEN** that event is rejected with reason `app_mismatch` and the rest of the batch is processed

### Requirement: Optional attestation
A producer MAY send a platform attestation token, such as a Firebase App Check or Play Integrity token, in the `X-Aries-Attestation` header. A receiver SHALL allow each app to require attestation, and for such apps SHALL respond 401 to requests whose token is missing or fails verification.

#### Scenario: Attestation required and missing
- **WHEN** an app is configured to require attestation and a request has no `X-Aries-Attestation` header
- **THEN** the receiver responds 401 and stores nothing

#### Scenario: Attestation not required
- **WHEN** an app does not require attestation and a request has no token
- **THEN** the receiver processes the batch normally

### Requirement: Beacon-compatible delivery
Because browsers cannot set custom headers on beacon requests, a receiver SHALL also accept the app key and attestation token as the query parameters `app_key` and `attestation` on `POST /v1/batch`, with the same rules as the headers, and SHALL accept a JSON body sent as `text/plain`, which avoids a CORS preflight. Producers SHALL use this form only for beacon delivery.

#### Scenario: Final flush when the page is hidden
- **WHEN** a producer sends its remaining events with a beacon request to `/v1/batch?app_key=<key>` as the page becomes hidden
- **THEN** the receiver authenticates the request with the query parameter and processes the batch

#### Scenario: Beacon body sent as plain text
- **WHEN** a beacon request carries the batch JSON with `Content-Type: text/plain;charset=UTF-8`
- **THEN** the receiver parses the body as JSON and processes the batch

### Requirement: Cross-origin requests
A receiver SHALL answer CORS preflight requests for `POST /v1/batch`, allowing the `Content-Type`, `Content-Encoding`, `X-Aries-App-Key` and `X-Aries-Attestation` headers, so that games running in browsers and WebViews can send events.

#### Scenario: Game in a Capacitor WebView
- **WHEN** a game served from a WebView origin sends a preflight request before posting a batch
- **THEN** the receiver responds with headers that allow the subsequent `POST`

### Requirement: Per-event results
A receiver that processes a batch SHALL respond 200 with `accepted` (count), `duplicates` (count) and `rejected` (a list of objects with `event_id`, `reason` and an optional human-readable `detail`). Valid events in a batch SHALL be stored even when other events in the same batch are rejected.

#### Scenario: Partially invalid batch
- **WHEN** a batch contains 48 valid events, 1 event already stored and 1 event with an unknown property
- **THEN** the receiver responds 200 with `accepted` 48, `duplicates` 1, and one `rejected` entry with reason `unknown_property`

### Requirement: Rejection reasons
The `reason` of a rejected event SHALL be one of `unsupported_version`, `schema_violation`, `unknown_property`, `oversized`, `app_mismatch`, `consent_not_granted` or `invalid_event_id`.

#### Scenario: Event without analytics consent
- **WHEN** a batch contains an `attempt_end` event with `consent.analytics` `false`
- **THEN** it is listed as rejected with reason `consent_not_granted`

### Requirement: Producer behavior on success
When a producer receives a 200 response, it SHALL remove every event of that batch from its queue, including duplicates and rejected events, and SHALL NOT resend rejected events. In development mode it SHALL report each rejection reason to the developer.

#### Scenario: Rejected event is not retried
- **WHEN** a 200 response lists one event as rejected with reason `schema_violation`
- **THEN** the producer removes that event from its queue and never sends it again

### Requirement: Producer behavior on retryable failures
On status 429, any 5xx status, a timeout or a network error, a producer SHALL keep the batch in its queue and retry with exponential backoff and random jitter. When the response includes a `Retry-After` header, the producer SHALL wait at least that long.

#### Scenario: Receiver overloaded
- **WHEN** a receiver responds 429 with `Retry-After: 60`
- **THEN** the producer keeps the events and does not retry for at least 60 seconds

#### Scenario: Device offline
- **WHEN** a producer has no network connection for two hours
- **THEN** its events stay in the persistent queue and are sent after connectivity returns

### Requirement: Producer behavior on non-retryable failures
On status 413, a producer SHALL split the batch and resend the halves. On status 400, it SHALL drop the batch, because resending would fail again. On status 401, it SHALL keep the events and pause sending for at least one hour before trying again.

#### Scenario: Batch too large
- **WHEN** a producer receives 413 for a batch of 600 events
- **THEN** it resends the events as smaller batches within the limits

#### Scenario: Misconfigured app key
- **WHEN** a producer receives 401
- **THEN** it keeps its queued events and does not send again for at least one hour

### Requirement: Idempotent delivery
Resending a batch, or any of its events, SHALL NOT create duplicate stored events. Events already stored SHALL be counted in `duplicates`.

#### Scenario: Response lost after storage
- **WHEN** a receiver stores a batch but the producer never receives the response and sends the batch again
- **THEN** the receiver responds with every event counted in `duplicates` and stores nothing new
