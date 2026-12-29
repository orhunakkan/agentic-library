# Multi-Process Task Scheduler Formal Specification

`TaskScheduler.tla` models Folio's multi-process background task scheduler competing for a single task using Postgres session advisory locks on each process's own dedicated `getLockDb()` connection pool, including separated `started()` / `finished()` writes on `getDb()`, mid-run lock connection loss, unlock RPC failures, and process crashes.

## Code Mapping

| TLA+ symbol | Implementation |
| --- | --- |
| `Conns == Procs \X Slots` | Per-process dedicated lock pool `getLockDb()` separate from `getDb()` ([db.ts:55-63](../../../src/server/db.ts#L55-L63)) |
| `procState[p]` | Per-process `attempt()` lifecycle (`claim` → `started` → `run` → `finished` → `finally release`) ([scheduler.ts:53-71](../../../src/server/tasks/scheduler.ts#L53-L71)) |
| `ReserveConn(p, c)` | `locks.reserve()` on the process's own `getLockDb()` pool ([store.ts:17](../../../src/server/tasks/store.ts#L17)) |
| `ClaimLock(p)` / `ClaimBusyOrError(p)` | `pg_try_advisory_lock(hashtext('folio.task.' \|\| name))`, releasing connection on busy/error ([store.ts:18-27](../../../src/server/tasks/store.ts#L18-L27)) |
| `RecordStartedOk(p)` / `RecordStartedFail(p)` | `store.started(name)` incrementing `task_runs.runs` on `getDb()`; failure jumps to `finally { await release() }` without incrementing `runs` ([scheduler.ts:56-70](../../../src/server/tasks/scheduler.ts#L56-L70), [store.ts:46-50](../../../src/server/tasks/store.ts#L46-L50)) |
| `LockConnLost(p)` | Lock connection drops while `task.run(db)` continues executing on `getDb()` without aborting; Postgres releases the session advisory lock and another process may claim it ([scheduler.ts:58-66](../../../src/server/tasks/scheduler.ts#L58-L66), [store.ts:9-13](../../../src/server/tasks/store.ts#L9-L13)) |
| `FinishSuccess(p)` / `FinishFailure(p)` / `RecordFinishedFail(p)` | `store.finished(name, null)` / `store.finished(name, error)` on `getDb()`, or DB error throwing into `finally { await release() }` ([scheduler.ts:58-70](../../../src/server/tasks/scheduler.ts#L58-L70), [store.ts:51-60](../../../src/server/tasks/store.ts#L51-L60)) |
| `UnlockOk(p)` / `DetectLostLock(p)` | `pg_advisory_unlock(...)` returning `held = TRUE` or logging `"the lock was gone before the run ended"` when `held = FALSE` before `connection.release()` ([store.ts:29-43](../../../src/server/tasks/store.ts#L29-L43)) |
| `UnlockRpcFail(p)` / `TerminateBackend(p)` | `pg_advisory_unlock` error entering `catch`, then `pg_terminate_backend(pg_backend_pid())` before `finally { connection.release() }` ([store.ts:34-43](../../../src/server/tasks/store.ts#L34-L43)) |
| `Crash(p)` | Process death mid-claim/start/run/unlock/terminate closing TCP sockets so Postgres drops the session advisory lock |

## Dual-Run Trace After `LockConnLost(p)` and Per-Task Concurrency Audit

Because `scheduler.ts` runs `task.run(db)` on `getDb()` while the advisory lock lives on a reserved connection from `getLockDb()`, losing the lock connection mid-run (`LockConnLost(p1)`) causes Postgres to release `lockConn` while `p1` continues running `task.run(db)` (`lockHeld[p1] = FALSE`). Process `p2` can then execute `ReserveConn(p2)` → `ClaimLock(p2)` → `RecordStartedOk(p2)`, producing a deliberate dual-run state where both `p1` and `p2` are in `"running"` (with `lockHeld[p1] = FALSE` and `lockHeld[p2] = TRUE`), until `p1` completes and `DetectLostLock(p1)` logs `"the lock was gone before the run ended"`.

Per-task concurrency audit of `TASKS` ([tasks.ts:96-123](../../../src/server/tasks/tasks.ts#L96-L123)):

- **`sweeps`**: Idempotent `DELETE` queries over expired rows; concurrent runs are safe.
- **`feeds`**: Leases due feeds in Postgres using `FOR UPDATE SKIP LOCKED`; concurrent runs cannot double-poll the same feed.
- **`webhooks`**: Leases due deliveries in Postgres using `FOR UPDATE SKIP LOCKED`; concurrent runs cannot double-deliver the same attempt.
- **`transcripts`**: Leases pending transcription jobs in Postgres using `FOR UPDATE SKIP LOCKED`; concurrent runs cannot double-start the same job.
- **`search index`** ([library-search/index.ts:46-76](../../../src/server/library-search/index.ts#L46-L76)): Data-safe because the primary key on `user_book_pages` prevents duplicate rows or corruption, though a concurrent run on the same chapter will fail with PostgreSQL unique-violation error `23505` (caught per chapter and retried on the next tick).

## Checked Invariants and Temporal Properties

| Invariant / Property | Verified by |
| --- | --- |
| `TypeOK` | TLC model check (`pnpm spec:check`) |
| `MutualExclusionWhileLockHeld` | [scheduler.property.integration.test.ts](../../integration/server/tasks/scheduler.property.integration.test.ts), [store.integration.test.ts](../../integration/server/tasks/store.integration.test.ts), [mutants.json](mutants.json) (`claim-ignores-held-lock`) |
| `LockMatchesRunner` | [scheduler.property.integration.test.ts](../../integration/server/tasks/scheduler.property.integration.test.ts), [mutants.json](mutants.json) (`crash-keeps-lock-conn`) |
| `NoOrphanedLockAfterCrash` | [scheduler.property.integration.test.ts](../../integration/server/tasks/scheduler.property.integration.test.ts), [store.integration.test.ts](../../integration/server/tasks/store.integration.test.ts) |
| `AccountingBound` | [scheduler.property.integration.test.ts](../../integration/server/tasks/scheduler.property.integration.test.ts), [store.integration.test.ts](../../integration/server/tasks/store.integration.test.ts), [mutants.json](mutants.json) (`record-started-fail-increments-runs`) |
| `EventuallyProgresses` (liveness) | [scheduler.property.integration.test.ts](../../integration/server/tasks/scheduler.property.integration.test.ts), [scheduler.test.ts](../../unit/server/tasks/scheduler.test.ts) |
| Deadlock freedom | TLC default `CHECK_DEADLOCK TRUE` |

## Running

```sh
pnpm spec:check
```
