# Design

## Context

The operating system can kill an app in the background at any time without notice. The move to the background is the last moment a producer can count on.

## Decisions

### 1. A new event, not several `session_end`

Sending a provisional `session_end` on every move to the background was rejected:
- A fullscreen ad can pause the app, so the post-ad exit rate would count watched ads as exits.
- `sessions_daily` takes one length per `session_end`; partial lengths would lower the median.
- Every consumer would have to tell provisional ends from final ones, across SDK versions.

### 2. Accumulated foreground time

`duration_ms` is the session's total so far, not the time since the last pause. Any one pause is then enough: losing an earlier one does not matter, and the metrics layer takes the largest instead of adding them up.

### 3. First in the beacon

Browsers cap pending beacons at 64 KB, and the SDK fills its beacon from the oldest event. With a long offline queue the pause would be left out, so it goes first, followed by its session's `session_start` if that is still unsent: without the start the metrics layer has no session to attach it to. Batches have no required order: `seq` gives it.

### 4. One pause per move to the background

Browsers can fire both `visibilitychange` and `pagehide`. A producer emits only when the session was in the foreground.

### 5. A pause says nothing about what follows an ad

`ad_placement_funnel_daily` counts it neither as an exit nor as activity. The players who leave for good right after an ad stay `unknown`, as today, so counting late pauses as "stayed" would bias the exit rate down. The rates also stay comparable with SDK versions that do not send the event.

## Risks

- **Time after the last pause is not counted** when the app returns to the foreground and crashes there, and the player never comes back. The result is still a lower bound.
- **Play time is not strictly comparable across SDK versions**: older ones keep the estimate. `estimated` tells them apart.
- **Delivery is best effort.** A pause that is not delivered stays queued until the next launch, like any other event.
