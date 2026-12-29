# Multi-Device Sync Formal Specification

`Sync.tla` models Folio's multi-device reading and listening progress sync protocol across offline edits, out-of-order and duplicated network deliveries, retries, and client pull-merges.

## Code Mapping

| TLA+ symbol | Implementation |
| --- | --- |
| `local[d]` | Browser local storage reading/listening places ([local.ts](../../../src/client/features/sync/local.ts)) |
| `outbox[d]` | Per-key latest-write held entry in `createOutbox` ([outbox.ts](../../../src/client/features/sync/outbox.ts)) |
| `LocalEdit(d, p, t)` | `outbox.add(item)` with per-device monotonic timestamps (allowing equal-timestamp ties across devices) replacing any older held write for the same key ([outbox.ts](../../../src/client/features/sync/outbox.ts)) |
| `SendFromOutbox(d)` / `DropInFlight(m)` | `drain()` batch flushing and failed-send retention for retry ([outbox.ts](../../../src/client/features/sync/outbox.ts)) |
| `DeliverToServer(m, keepInFlight)` | `saveBatch` upsert guarded by `where reading_places.at < excluded.at` / `listening_places.at < excluded.at` ([store.ts](../../../src/server/sync/store.ts)), followed by `dropUnchanged` ([outbox.ts](../../../src/client/features/sync/outbox.ts)) |
| `Poll(d)` | `merge(local, remote, username)` adopting remote when `~isNewer(local.at, remote.at)` and pushing local when `isNewer(local.at, remote.at)` ([merge.ts](../../../src/client/features/sync/merge.ts)) |

## Checked Invariants

- **`TypeOK`**: Every variable remains within its modeled domain.
- **`MonotonicServerTimestamp`**: `server.at` never decreases across any transition.
- **`NoOlderOverwrite`**: Once a write with timestamp `t` is accepted by the server, no older write (`< t`) can ever replace it.
- **`ConvergenceWhenQuiescent`**: Once all outboxes and in-flight messages drain and every device has polled the server, every device agrees with the server on the winning highest-timestamp place.
- **Deadlock freedom**: Enabled by default in TLC (`CHECK_DEADLOCK TRUE`).

## Running

```sh
pnpm spec:check
```
