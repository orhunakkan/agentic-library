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

| Invariant / Property | Verified by |
| --- | --- |
| `TypeOK` | TLC model check (`pnpm spec:check`) |
| `MonotonicServerTimestamp` | [sync-idempotence.property.integration.test.ts](../../integration/server/sync/sync-idempotence.property.integration.test.ts), [mutants.json](mutants.json) (`drop-monotonic-server-guard`) |
| `NoOlderOverwrite` | [sync-idempotence.property.integration.test.ts](../../integration/server/sync/sync-idempotence.property.integration.test.ts), [merge.property.test.ts](../../unit/client/features/sync/merge.property.test.ts), [mutants.json](mutants.json) (`allow-equal-timestamp-overwrite`) |
| `ConvergenceWhenQuiescent` | [convergence.property.integration.test.ts](../../integration/server/sync/convergence.property.integration.test.ts), [sync-idempotence.property.integration.test.ts](../../integration/server/sync/sync-idempotence.property.integration.test.ts), [merge.property.test.ts](../../unit/client/features/sync/merge.property.test.ts) |
| `EventuallyConverges` (liveness) | [convergence.property.integration.test.ts](../../integration/server/sync/convergence.property.integration.test.ts), [mutants.json](mutants.json) (`drop-deliver-fairness`) |
| Deadlock freedom | TLC default `CHECK_DEADLOCK TRUE` (non-vacuous via guarded `Poll(d)` and `QuiescentStutter`) |

## Running

```sh
pnpm spec:check
```
