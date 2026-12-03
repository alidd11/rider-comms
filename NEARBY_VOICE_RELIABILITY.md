# Nearby Voice reliability programme

Scope: one draft PR for native and PWA public Nearby Voice, preserving private ride voice, privacy-isolated LiveKit rooms, the opt-in Ride Safe 8 mph policy and existing infrastructure.

## Delivery checklist

- [x] Initial native Go Live requires server-accepted GPS/presence.
- [x] Prevent overlapping native GPS polling; serialize presence POST/DELETE and roll back failed first joins.
- [x] Add focused native regression test cases (CI and native builds passed at `0cdc4bd`).
- [ ] Review cancellation/session generation and consent across both clients, including rapid rejoin, logout and private ride handover.
- [x] Implement reciprocal capped peer selection with bilateral block filtering and a crowded-graph regression test (all four workflows passed at `95405ca`).
- [ ] Verify dense rider topology under load and authoritative revocation, including rank changes and stale presence.
- [x] Native: distinguish room transport from remote participant presence; reconcile muted peers, release unused audio sessions, require fresh tokens on unmute and guard late room callbacks (all four workflows passed at `9e20ef9`, including the overlap retry).
- [x] PWA: guard public leave/rejoin and authorization expiry with generations, cancel stale meter acquisition, recheck pending peer mutes, serialize microphone mutations and disconnect failed rooms. Added rapid rejoin regression (all four workflows passed at `fce4985`, including regenerated PWA bundle).
- [x] PWA: distinguish remote presence, transport reconnect and browser-blocked playback; provide direct-tap audio recovery and clear session-scoped peer history. Extended browser regression (new-head CI pending).
- [ ] Verify actual subscribed audio and microphone readiness, reconnect behaviour and multi-peer physical audio.
- [x] Native: serialize/coalesce VOX track mutations, fail closed on rejected mic operations, re-arm on disconnect or replacement microphone, and add focused regressions (CI, native builds and security staging passed at `e53a131`; overlap workflow cancelled).
- [ ] Evaluate shared microphone capture and synchronized VOX across pair rooms, Bluetooth routing/recovery, wind noise, headset and volume controls.
- [ ] Verify Ride Safe transition, mute/leave and navigation independence.
- [ ] Improve native/PWA connection states, accessible voice controls, mic test, sensitivity, connection quality and optional features (push-to-talk, cues, friends-only).
- [ ] Add privacy-preserving Staff Hub voice/connectivity metrics, coordinate with PR #652 before editing shared dashboard files.
- [ ] Confirm background/locked-screen and external navigation capabilities; communicate platform limitations rather than promise impossible PWA parity.
- [ ] Regression tests, exact-head CI, actual two-way audio on iOS/Android/PWA, Bluetooth helmet and wind testing, cellular/Wi-Fi switching and crowded sessions.

## Merge policy

Draft until all scope is implemented or explicitly agreed deferred, exact-head checks pass, and physical-device gaps are disclosed. No production deployment or merge without owner approval. No new paid infrastructure. Pull latest main before each round; no force-push or rebase; only retry failed infrastructure jobs once. Coordinate shared files with other open PRs.
