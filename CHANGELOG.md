# Changelog

## [0.2.0] - 2026-12-27

- `session_pause`: sent every time the app goes to the background, with the session's foreground time so far, so a session's length is known even when the player never returns. Consent-exempt. **Update the collector first**: an older one rejects the event.
- The client also tries to deliver its queue when the app goes to the background.

## [0.1.0] - 2026-12-20

- Initial release of the Aries v0.1 Unity SDK (`com.aries.sdk`).
- Zero-dependency pure C# core (`AriesClient`, `BatchTransport`, `FileKeyValueStore`, `FileEventQueue`, `UuidV7`, `MiniJson`).
- Unity runtime integration (`AriesUnity`, `AriesSettings`, `UnityWebRequestTransport`, `UnityDeviceDetector`).
- Full compliance with all 21 Aries v0.1 producer conformance vectors and JSON Schema validation.
