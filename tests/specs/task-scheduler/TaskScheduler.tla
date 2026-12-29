---- MODULE TaskScheduler ----
EXTENDS Naturals, FiniteSets

\* Multi-process background task scheduler protocol modeled after:
\*   - src/server/tasks/scheduler.ts (attempt: claim -> started -> run -> finished -> finally release)
\*   - src/server/tasks/store.ts (postgresTaskStore: per-process getLockDb() pool, pg_try_advisory_lock,
\*     pg_advisory_unlock detecting lost locks, pg_terminate_backend on unlock error, session lock drop on crash)
\*   - src/server/db.ts (getDb() vs getLockDb() separate per-process pools)

CONSTANTS
    Procs,      \* Finite set of Folio server processes (e.g. {p1, p2, p3})
    Slots,      \* Finite set of lock-pool connection slots per process (e.g. {s1})
    MaxRuns,    \* Upper bound on total started runs for finite model checking (e.g. 3)
    NoConn,     \* Model value representing no reserved / holding connection
    Pooled      \* Model value representing a connection idle in its process's lock pool

VARIABLES
    procState,      \* [Procs -> States]
    procConn,       \* [Procs -> Conns \cup {NoConn}]: reserved connection from the process's own getLockDb() pool
    connOwner,      \* [Conns -> Procs \cup {Pooled}]: who currently holds each per-process pool connection
    lockConn,       \* Conns \cup {NoConn}: Postgres backend session currently holding the advisory lock
    lockHeld,       \* [Procs -> BOOLEAN]: whether Postgres still holds the advisory lock on p's connection
    runs,           \* 0..MaxRuns: task_runs.runs counter (incremented by store.started())
    succeeded,      \* 0..MaxRuns: completed successful runs (store.finished(name, null))
    failed,         \* 0..MaxRuns: completed failed runs (store.finished(name, error))
    finishFailed,   \* 0..MaxRuns: runs whose store.finished() DB write threw
    startedRun,     \* [Procs -> BOOLEAN]: whether proc called started() and not yet finished()
    crashedMidRun   \* 0..MaxRuns: runs whose process crashed between started() and finished()

vars == <<procState, procConn, connOwner, lockConn, lockHeld, runs, succeeded, failed, finishFailed, startedRun, crashedMidRun>>

Conns == Procs \X Slots

States == {"idle", "claiming", "starting", "running", "unlocking", "terminating", "crashed"}

TypeOK ==
    /\ procState \in [Procs -> States]
    /\ procConn \in [Procs -> Conns \cup {NoConn}]
    /\ \A p \in Procs : procConn[p] # NoConn => procConn[p][1] = p
    /\ connOwner \in [Conns -> Procs \cup {Pooled}]
    /\ \A c \in Conns : connOwner[c] # Pooled => connOwner[c] = c[1]
    /\ lockConn \in Conns \cup {NoConn}
    /\ lockHeld \in [Procs -> BOOLEAN]
    /\ runs \in 0..MaxRuns
    /\ succeeded \in 0..MaxRuns
    /\ failed \in 0..MaxRuns
    /\ finishFailed \in 0..MaxRuns
    /\ startedRun \in [Procs -> BOOLEAN]
    /\ crashedMidRun \in 0..MaxRuns

Init ==
    /\ procState = [p \in Procs |-> "idle"]
    /\ procConn = [p \in Procs |-> NoConn]
    /\ connOwner = [c \in Conns |-> Pooled]
    /\ lockConn = NoConn
    /\ lockHeld = [p \in Procs |-> FALSE]
    /\ runs = 0
    /\ succeeded = 0
    /\ failed = 0
    /\ finishFailed = 0
    /\ startedRun = [p \in Procs |-> FALSE]
    /\ crashedMidRun = 0

\* Process reserves an idle connection from its own dedicated getLockDb() pool (store.ts:17).
ReserveConn(p, c) ==
    /\ procState[p] = "idle"
    /\ c \in Conns
    /\ c[1] = p
    /\ connOwner[c] = Pooled
    /\ runs < MaxRuns
    /\ procState' = [procState EXCEPT ![p] = "claiming"]
    /\ procConn' = [procConn EXCEPT ![p] = c]
    /\ connOwner' = [connOwner EXCEPT ![c] = p]
    /\ UNCHANGED <<lockConn, lockHeld, runs, succeeded, failed, finishFailed, startedRun, crashedMidRun>>

\* pg_try_advisory_lock succeeds on the reserved connection (store.ts:19-20).
\* Separate from store.started() (scheduler.ts:57), which runs next on getDb().
ClaimLock(p) ==
    /\ procState[p] = "claiming"
    /\ procConn[p] # NoConn
    /\ lockConn = NoConn
    /\ runs < MaxRuns
    /\ lockConn' = procConn[p]
    /\ lockHeld' = [lockHeld EXCEPT ![p] = TRUE]
    /\ procState' = [procState EXCEPT ![p] = "starting"]
    /\ UNCHANGED <<procConn, connOwner, runs, succeeded, failed, finishFailed, startedRun, crashedMidRun>>

\* pg_try_advisory_lock returns false (lock busy) or throws (store.ts:21-27): release connection back to own pool.
ClaimBusyOrError(p) ==
    /\ procState[p] = "claiming"
    /\ procConn[p] # NoConn
    /\ LET c == procConn[p]
       IN /\ procState' = [procState EXCEPT ![p] = "idle"]
          /\ procConn' = [procConn EXCEPT ![p] = NoConn]
          /\ connOwner' = [connOwner EXCEPT ![c] = Pooled]
          /\ UNCHANGED <<lockConn, lockHeld, runs, succeeded, failed, finishFailed, startedRun, crashedMidRun>>

\* store.started(name) succeeds on getDb() (scheduler.ts:57, store.ts:46-50), incrementing task_runs.runs.
RecordStartedOk(p) ==
    /\ procState[p] = "starting"
    /\ runs < MaxRuns
    /\ runs' = runs + 1
    /\ startedRun' = [startedRun EXCEPT ![p] = TRUE]
    /\ procState' = [procState EXCEPT ![p] = "running"]
    /\ UNCHANGED <<procConn, connOwner, lockConn, lockHeld, succeeded, failed, finishFailed, crashedMidRun>>

\* store.started(name) throws on getDb(): finally { await release() } runs without incrementing runs (scheduler.ts:57-70).
RecordStartedFail(p) ==
    /\ procState[p] = "starting"
    /\ procState' = [procState EXCEPT ![p] = "unlocking"]
    /\ UNCHANGED <<procConn, connOwner, lockConn, lockHeld, runs, succeeded, failed, finishFailed, startedRun, crashedMidRun>>

\* While p is running task.run(db) on getDb(), its lock connection dies and Postgres releases the session advisory lock.
\* scheduler.ts does not abort task.run(db), so p stays running with lockHeld[p] = FALSE while another process may claim.
LockConnLost(p) ==
    /\ procState[p] = "running"
    /\ lockHeld[p] = TRUE
    /\ lockConn' = IF lockConn = procConn[p] THEN NoConn ELSE lockConn
    /\ lockHeld' = [lockHeld EXCEPT ![p] = FALSE]
    /\ UNCHANGED <<procState, procConn, connOwner, runs, succeeded, failed, finishFailed, startedRun, crashedMidRun>>

\* Task completes without throwing and store.finished(name, null) succeeds (scheduler.ts:65, store.ts:51-54).
FinishSuccess(p) ==
    /\ procState[p] = "running"
    /\ startedRun[p] = TRUE
    /\ succeeded' = succeeded + 1
    /\ startedRun' = [startedRun EXCEPT ![p] = FALSE]
    /\ procState' = [procState EXCEPT ![p] = "unlocking"]
    /\ UNCHANGED <<procConn, connOwner, lockConn, lockHeld, runs, failed, finishFailed, crashedMidRun>>

\* Task throws and store.finished(name, error) succeeds (scheduler.ts:60-63, store.ts:56-59).
FinishFailure(p) ==
    /\ procState[p] = "running"
    /\ startedRun[p] = TRUE
    /\ failed' = failed + 1
    /\ startedRun' = [startedRun EXCEPT ![p] = FALSE]
    /\ procState' = [procState EXCEPT ![p] = "unlocking"]
    /\ UNCHANGED <<procConn, connOwner, lockConn, lockHeld, runs, succeeded, finishFailed, crashedMidRun>>

\* store.finished(name, ...) throws on getDb(): finally { await release() } still runs (scheduler.ts:62-70).
RecordFinishedFail(p) ==
    /\ procState[p] = "running"
    /\ startedRun[p] = TRUE
    /\ finishFailed' = finishFailed + 1
    /\ startedRun' = [startedRun EXCEPT ![p] = FALSE]
    /\ procState' = [procState EXCEPT ![p] = "unlocking"]
    /\ UNCHANGED <<procConn, connOwner, lockConn, lockHeld, runs, succeeded, failed, crashedMidRun>>

\* Normal unlock: pg_advisory_unlock returns held = TRUE and connection.release() returns slot to own pool (store.ts:31-42).
UnlockOk(p) ==
    /\ procState[p] = "unlocking"
    /\ procConn[p] # NoConn
    /\ lockHeld[p] = TRUE
    /\ LET c == procConn[p]
       IN /\ lockConn' = IF lockConn = c THEN NoConn ELSE lockConn
          /\ lockHeld' = [lockHeld EXCEPT ![p] = FALSE]
          /\ connOwner' = [connOwner EXCEPT ![c] = Pooled]
          /\ procConn' = [procConn EXCEPT ![p] = NoConn]
          /\ procState' = [procState EXCEPT ![p] = "idle"]
          /\ UNCHANGED <<runs, succeeded, failed, finishFailed, startedRun, crashedMidRun>>

\* Lost-lock unlock: pg_advisory_unlock returns held = FALSE, logs "the lock was gone before the run ended" (store.ts:33),
\* and connection.release() returns slot without disturbing any other process's active lockConn.
DetectLostLock(p) ==
    /\ procState[p] = "unlocking"
    /\ procConn[p] # NoConn
    /\ lockHeld[p] = FALSE
    /\ LET c == procConn[p]
       IN /\ connOwner' = [connOwner EXCEPT ![c] = Pooled]
          /\ procConn' = [procConn EXCEPT ![p] = NoConn]
          /\ procState' = [procState EXCEPT ![p] = "idle"]
          /\ UNCHANGED <<lockConn, lockHeld, runs, succeeded, failed, finishFailed, startedRun, crashedMidRun>>

\* Unlock RPC error: pg_advisory_unlock throws (store.ts:34-40); catch enters "terminating" to run pg_terminate_backend.
UnlockRpcFail(p) ==
    /\ procState[p] = "unlocking"
    /\ procConn[p] # NoConn
    /\ procState' = [procState EXCEPT ![p] = "terminating"]
    /\ UNCHANGED <<procConn, connOwner, lockConn, lockHeld, runs, succeeded, failed, finishFailed, startedRun, crashedMidRun>>

\* Catch executes pg_terminate_backend(pg_backend_pid()) to drop the backend session and lock before connection.release().
TerminateBackend(p) ==
    /\ procState[p] = "terminating"
    /\ procConn[p] # NoConn
    /\ LET c == procConn[p]
       IN /\ lockConn' = IF lockConn = c THEN NoConn ELSE lockConn
          /\ lockHeld' = [lockHeld EXCEPT ![p] = FALSE]
          /\ connOwner' = [connOwner EXCEPT ![c] = Pooled]
          /\ procConn' = [procConn EXCEPT ![p] = NoConn]
          /\ procState' = [procState EXCEPT ![p] = "idle"]
          /\ UNCHANGED <<runs, succeeded, failed, finishFailed, startedRun, crashedMidRun>>

\* Process crashes mid-claim, mid-start, mid-run, mid-unlock, or mid-terminate: TCP socket closes and Postgres drops lock.
Crash(p) ==
    /\ procState[p] \in {"claiming", "starting", "running", "unlocking", "terminating"}
    /\ LET c == procConn[p]
       IN /\ lockConn' = IF c # NoConn /\ lockConn = c THEN NoConn ELSE lockConn
          /\ lockHeld' = [lockHeld EXCEPT ![p] = FALSE]
          /\ connOwner' = IF c # NoConn THEN [connOwner EXCEPT ![c] = Pooled] ELSE connOwner
          /\ procConn' = [procConn EXCEPT ![p] = NoConn]
          /\ procState' = [procState EXCEPT ![p] = "crashed"]
          /\ crashedMidRun' = IF startedRun[p] THEN crashedMidRun + 1 ELSE crashedMidRun
          /\ startedRun' = [startedRun EXCEPT ![p] = FALSE]
          /\ UNCHANGED <<runs, succeeded, failed, finishFailed>>

\* Supervisor restarts a crashed server process into idle state.
Restart(p) ==
    /\ procState[p] = "crashed"
    /\ procState' = [procState EXCEPT ![p] = "idle"]
    /\ UNCHANGED <<procConn, connOwner, lockConn, lockHeld, runs, succeeded, failed, finishFailed, startedRun, crashedMidRun>>

\* Terminal idle step once the bounded run budget is reached and every process is cleanly idle or crashed.
BudgetReachedIdle ==
    /\ runs = MaxRuns
    /\ \A p \in Procs : procState[p] \in {"idle", "crashed"}
    /\ UNCHANGED vars

Next ==
    \/ \E p \in Procs, c \in Conns : ReserveConn(p, c)
    \/ \E p \in Procs : ClaimLock(p)
    \/ \E p \in Procs : ClaimBusyOrError(p)
    \/ \E p \in Procs : RecordStartedOk(p)
    \/ \E p \in Procs : RecordStartedFail(p)
    \/ \E p \in Procs : LockConnLost(p)
    \/ \E p \in Procs : FinishSuccess(p)
    \/ \E p \in Procs : FinishFailure(p)
    \/ \E p \in Procs : RecordFinishedFail(p)
    \/ \E p \in Procs : UnlockOk(p)
    \/ \E p \in Procs : DetectLostLock(p)
    \/ \E p \in Procs : UnlockRpcFail(p)
    \/ \E p \in Procs : TerminateBackend(p)
    \/ \E p \in Procs : Crash(p)
    \/ \E p \in Procs : Restart(p)
    \/ BudgetReachedIdle

Fairness ==
    /\ \A p \in Procs : WF_vars(\E c \in Conns : ReserveConn(p, c))
    /\ \A p \in Procs : SF_vars(ClaimLock(p))
    /\ \A p \in Procs : WF_vars(ClaimBusyOrError(p) /\ (runs = MaxRuns \/ lockConn # NoConn))
    /\ \A p \in Procs : SF_vars(RecordStartedOk(p))
    /\ \A p \in Procs : WF_vars(FinishSuccess(p) \/ FinishFailure(p))
    /\ \A p \in Procs : WF_vars(UnlockOk(p))
    /\ \A p \in Procs : WF_vars(DetectLostLock(p))
    /\ \A p \in Procs : WF_vars(TerminateBackend(p))

Spec == Init /\ [][Next]_vars /\ Fairness

\* ---- Safety Invariants ----

\* At most one process holding the advisory lock is in starting or running at any point in time.
\* (A process whose lock connection died via LockConnLost keeps running with lockHeld[p] = FALSE;
\*  see README.md for the per-task concurrency audit of dual-run safety.)
MutualExclusionWhileLockHeld ==
    Cardinality({p \in Procs : procState[p] \in {"starting", "running"} /\ lockHeld[p]}) <= 1

\* Every process that holds the advisory lock owns the connection in lockConn from its own pool,
\* and no pooled idle connection ever holds an advisory lock.
LockMatchesRunner ==
    /\ \A p \in Procs :
        lockHeld[p] =>
            /\ procState[p] \in {"starting", "running", "unlocking", "terminating"}
            /\ procConn[p] # NoConn
            /\ lockConn = procConn[p]
            /\ connOwner[procConn[p]] = p
    /\ \A c \in Conns :
        connOwner[c] = Pooled => lockConn # c

\* A crashed process never owns a connection or holds the advisory lock, and any active
\* advisory lock belongs to a live starting, running, unlocking, or terminating process.
NoOrphanedLockAfterCrash ==
    /\ \A p \in Procs :
        procState[p] = "crashed" =>
            /\ procConn[p] = NoConn
            /\ ~lockHeld[p]
            /\ \A c \in Conns : connOwner[c] # p
    /\ lockConn # NoConn =>
        /\ connOwner[lockConn] \in Procs
        /\ lockHeld[connOwner[lockConn]]
        /\ procState[connOwner[lockConn]] \in {"starting", "running", "unlocking", "terminating"}

\* Accounting bound: runs = succeeded + failed + finishFailed + in-flight started runs + crashedMidRun.
AccountingBound ==
    /\ runs >= succeeded + failed + finishFailed
    /\ runs - (succeeded + failed + finishFailed) =
        Cardinality({p \in Procs : startedRun[p]}) + crashedMidRun

\* ---- Liveness Properties ----

\* As long as at least one process stays alive, the scheduler eventually completes the bounded
\* run budget and all processes settle into idle or crashed.
EventuallyProgresses ==
    [](\E p \in Procs : procState[p] # "crashed") =>
        <>[](runs = MaxRuns /\ \A p \in Procs : procState[p] \in {"idle", "crashed"})

====
