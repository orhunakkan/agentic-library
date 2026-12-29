# Multi-Process Task Scheduler Formal Specification

`TaskScheduler.tla` models Folio's multi-process background task scheduler competing for a single task using Postgres session advisory locks on a dedicated connection pool, including mid-run process crashes and unlock RPC failures.

## Code Mapping

| TLA+ symbol | Implementation |
| --- | --- |
| `procState[p]` | Per-process `attempt()` lifecycle (`claim` → `started` → `run` → `finished` → `release`) ([scheduler.ts](../../../src/server/tasks/scheduler.ts)) |
| `ReserveConn(p, c)` | `locks.reserve()` on the dedicated `getLockDb()` connection pool ([store.ts](../../../src/server/tasks/store.ts)) |
| `ClaimSucceed(p)` / `ClaimBusyOrError(p)` | `pg_try_advisory_lock(hashtext('folio.task.' || name))` and `store.started(name)` incrementing `task_runs.runs` ([store.ts](../../../src/server/tasks/store.ts)) |
| `FinishSuccess(p)` / `FinishFailure(p)` | `store.finished(name, null)` / `store.finished(name, error)` ([scheduler.ts](../../../src/server/tasks/scheduler.ts), [store.ts](../../../src/server/tasks/store.ts)) |
| `UnlockOk(p)` | `pg_advisory_unlock(...)` followed by `connection.release()` ([store.ts](../../../src/server/tasks/store.ts)) |
| `UnlockRpcFail(p)` / `TerminateBackend(p)` | `pg_advisory_unlock` error entering `catch`, then `pg_terminate_backend(pg_backend_pid())` tearing down the backend session before `finally { connection.release() }` returns the pool slot ([store.ts](../../../src/server/tasks/store.ts)) |
| `Crash(p)` | Process death mid-claim/run/unlock dropping the TCP socket so Postgres releases the session advisory lock |

## Checked Invariants

- **`TypeOK`**: Every state variable stays in its modeled domain.
- **`MutualExclusion`**: At most one process is in `running` at any state.
- **`LockMatchesRunner`**: Every `running` process owns the connection holding the advisory lock, and no `pooled` idle connection holds a lock.
- **`NoOrphanedLockAfterCrash`**: A `crashed` process never holds a connection or advisory lock; any held lock belongs to a live `running` or `unlocking` process.
- **`AccountingBound`**: `runs >= succeeded + failed` and `runs - (succeeded + failed)` never exceeds the count of currently running plus crashed-mid-run executions.
- **Deadlock freedom**: Enabled by default in TLC (`CHECK_DEADLOCK TRUE`).

## Running

```sh
pnpm spec:check
```
