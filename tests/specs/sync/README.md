# Multi-Device Sync Formal Specification

`Sync.tla` models Folio's multi-device reading and listening progress sync protocol across offline edits, backwards device clock steps, out-of-order, dropped, and duplicated network deliveries, retries, and client pull-merges, checking both safety invariants and eventual convergence liveness.

## Code Mapping

| TLA+ symbol | Implementation |
| --- | --- |
| `local[d]` | Browser local storage reading/listening places ([local.ts](../../../src/client/features/sync/local.ts)) |
| `outbox[d]` | Per-key latest-write held entry in `createOutbox` ([outbox.ts:159-168](../../../src/client/features/sync/outbox.ts#L159-L168)) |
| `LocalEdit(d, p, t)` | `outbox.add(item)` with per-device monotonic timestamps (allowing equal-timestamp ties across devices) replacing any older held write for the same key ([outbox.ts:159-168](../../../src/client/features/sync/outbox.ts#L159-L168)) |
| `LocalEditBackwards(d, p, t)` | Device clock step backwards (`t <= local[d].at`): dropped by `if (there && isNewer(there.item.at, item.at)) return` without modifying `local` or `outbox` ([outbox.ts:162-163](../../../src/client/features/sync/outbox.ts#L162-L163)) |
| `SendFromOutbox(d)` / `DropInFlight(m)` | `drain()` batch flushing and failed-send retention for retry, bounded by `MaxDrops = 1` for liveness ([outbox.ts:170-196](../../../src/client/features/sync/outbox.ts#L170-L196)) |
| `DeliverToServer(m, keepInFlight)` | `saveBatch` upsert guarded by `where reading_places.at < excluded.at` / `listening_places.at < excluded.at` ([store.ts:34-66](../../../src/server/sync/store.ts#L34-L66)), followed by `dropUnchanged` ([outbox.ts:189](../../../src/client/features/sync/outbox.ts#L189)) |
| `Poll(d)` | `merge(local, remote, username)` adopting remote when `~isNewer(local.at, remote.at)` and pushing local when `isNewer(local.at, remote.at)`, guarded on `~polled[d] \/ server # local[d]` ([merge.ts:87-143](../../../src/client/features/sync/merge.ts#L87-L143)) |
| `QuiescentStutter` | Terminal stutter enabled only when all outboxes are `None`, `inFlight = {}`, and `\A d \in Devices : polled[d] /\ local[d] = server`, making TLC's deadlock check non-vacuous |

## Checked Invariants and Temporal Properties

- **`TypeOK`**: Every variable remains within its modeled domain.
- **`MonotonicServerTimestamp`**: `server.at` never decreases across any transition.
- **`NoOlderOverwrite`**: Once a write with timestamp `t` is accepted by the server, no older write (`< t`) can ever replace it.
- **`ConvergenceWhenQuiescent`**: Once all outboxes and in-flight messages drain and every device has polled the server, every device agrees with the server on the winning highest-timestamp place.
- **`EventuallyConverges`** (liveness): Under weak fairness on `SendFromOutbox`, `DeliverToServer(m, FALSE)`, and `Poll` (with bounded `MaxDrops = 1`), `<>[](\A d \in Devices : local[d] = server /\ outbox[d] = None /\ inFlight = {})`.
- **Deadlock freedom**: Enabled by default in TLC (`CHECK_DEADLOCK TRUE`), genuinely non-vacuous because `Poll(d)` is guarded and `QuiescentStutter` is enabled only in true quiescent convergence.

## Running

```sh
pnpm spec:check
```
