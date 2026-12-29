---- MODULE TaskScheduler ----
EXTENDS Naturals, FiniteSets

\* Multi-process background task scheduler protocol modeled after:
\*   - src/server/tasks/scheduler.ts (attempt: claim -> started -> run -> finished -> finally release)
\*   - src/server/tasks/store.ts (postgresTaskStore: dedicated lock pool, pg_try_advisory_lock,
\*     pg_advisory_unlock, pg_terminate_backend on unlock error, session lock release on crash)

CONSTANTS
    Procs,      \* Finite set of Folio server processes (e.g. {p1, p2, p3})
    Conns,      \* Finite set of dedicated lock-pool connections (e.g. {c1, c2, c3})
    MaxRuns     \* Upper bound on total started runs for finite model checking (e.g. 3)

VARIABLES
    procState,      \* [Procs -> {"idle", "claiming", "running", "unlocking", "terminating", "crashed"}]
    procConn,       \* [Procs -> Conns \cup {NoConn}]: reserved lock-pool connection
    connOwner,      \* [Conns -> Procs \cup {Pooled}]: who currently holds each connection
    lockConn,       \* Conns \cup {NoConn}: Postgres backend session holding the advisory lock
    runs,           \* 0..MaxRuns: task_runs.runs counter
    succeeded,      \* 0..MaxRuns: completed successful runs
    failed,         \* 0..MaxRuns: task_runs.failures counter
    startedRun,     \* [Procs -> BOOLEAN]: whether proc called started() and not yet finished()
    crashedMidRun   \* 0..MaxRuns: runs whose process crashed between started() and finished()

vars == <<procState, procConn, connOwner, lockConn, runs, succeeded, failed, startedRun, crashedMidRun>>

NoConn == "none"
Pooled == "pooled"

States == {"idle", "claiming", "running", "unlocking", "terminating", "crashed"}

TypeOK ==
    /\ procState \in [Procs -> States]
    /\ procConn \in [Procs -> Conns \cup {NoConn}]
    /\ connOwner \in [Conns -> Procs \cup {Pooled}]
    /\ lockConn \in Conns \cup {NoConn}
    /\ runs \in 0..MaxRuns
    /\ succeeded \in 0..MaxRuns
    /\ failed \in 0..MaxRuns
    /\ startedRun \in [Procs -> BOOLEAN]
    /\ crashedMidRun \in 0..MaxRuns

Init ==
    /\ procState = [p \in Procs |-> "idle"]
    /\ procConn = [p \in Procs |-> NoConn]
    /\ connOwner = [c \in Conns |-> Pooled]
    /\ lockConn = NoConn
    /\ runs = 0
    /\ succeeded = 0
    /\ failed = 0
    /\ startedRun = [p \in Procs |-> FALSE]
    /\ crashedMidRun = 0

\* Process reserves an idle connection from the dedicated locks pool (locks.reserve()).
ReserveConn(p, c) ==
    /\ procState[p] = "idle"
    /\ connOwner[c] = Pooled
    /\ runs < MaxRuns
    /\ procState' = [procState EXCEPT ![p] = "claiming"]
    /\ procConn' = [procConn EXCEPT ![p] = c]
    /\ connOwner' = [connOwner EXCEPT ![c] = p]
    /\ UNCHANGED <<lockConn, runs, succeeded, failed, startedRun, crashedMidRun>>

\* pg_try_advisory_lock succeeds on the reserved connection and store.started() increments runs.
ClaimSucceed(p) ==
    /\ procState[p] = "claiming"
    /\ procConn[p] # NoConn
    /\ lockConn = NoConn
    /\ runs < MaxRuns
    /\ lockConn' = procConn[p]
    /\ procState' = [procState EXCEPT ![p] = "running"]
    /\ runs' = runs + 1
    /\ startedRun' = [startedRun EXCEPT ![p] = TRUE]
    /\ UNCHANGED <<procConn, connOwner, succeeded, failed, crashedMidRun>>

\* pg_try_advisory_lock returns false (another session holds the lock) or throws: release connection back to pool.
ClaimBusyOrError(p) ==
    /\ procState[p] = "claiming"
    /\ procConn[p] # NoConn
    /\ LET c == procConn[p]
       IN /\ procState' = [procState EXCEPT ![p] = "idle"]
          /\ procConn' = [procConn EXCEPT ![p] = NoConn]
          /\ connOwner' = [connOwner EXCEPT ![c] = Pooled]
          /\ UNCHANGED <<lockConn, runs, succeeded, failed, startedRun, crashedMidRun>>

\* Task completes without throwing: store.finished(name, null) runs before finally { release() }.
FinishSuccess(p) ==
    /\ procState[p] = "running"
    /\ startedRun[p] = TRUE
    /\ succeeded' = succeeded + 1
    /\ startedRun' = [startedRun EXCEPT ![p] = FALSE]
    /\ procState' = [procState EXCEPT ![p] = "unlocking"]
    /\ UNCHANGED <<procConn, connOwner, lockConn, runs, failed, crashedMidRun>>

\* Task throws: store.finished(name, error) increments failures before finally { release() }.
FinishFailure(p) ==
    /\ procState[p] = "running"
    /\ startedRun[p] = TRUE
    /\ failed' = failed + 1
    /\ startedRun' = [startedRun EXCEPT ![p] = FALSE]
    /\ procState' = [procState EXCEPT ![p] = "unlocking"]
    /\ UNCHANGED <<procConn, connOwner, lockConn, runs, succeeded, crashedMidRun>>

\* Normal unlock: pg_advisory_unlock releases the session lock and connection.release() returns it to pool.
UnlockOk(p) ==
    /\ procState[p] = "unlocking"
    /\ procConn[p] # NoConn
    /\ LET c == procConn[p]
       IN /\ lockConn' = IF lockConn = c THEN NoConn ELSE lockConn
          /\ connOwner' = [connOwner EXCEPT ![c] = Pooled]
          /\ procConn' = [procConn EXCEPT ![p] = NoConn]
          /\ procState' = [procState EXCEPT ![p] = "idle"]
          /\ UNCHANGED <<runs, succeeded, failed, startedRun, crashedMidRun>>

\* Unlock RPC error: pg_advisory_unlock throws while the backend may still hold the lock;
\* the catch block enters "terminating" before running pg_terminate_backend(pg_backend_pid()).
UnlockRpcFail(p) ==
    /\ procState[p] = "unlocking"
    /\ procConn[p] # NoConn
    /\ procState' = [procState EXCEPT ![p] = "terminating"]
    /\ UNCHANGED <<procConn, connOwner, lockConn, runs, succeeded, failed, startedRun, crashedMidRun>>

\* Catch block executes pg_terminate_backend(pg_backend_pid()) to destroy the backend session
\* (dropping the advisory lock) before finally { connection.release() } returns the slot to the pool.
TerminateBackend(p) ==
    /\ procState[p] = "terminating"
    /\ procConn[p] # NoConn
    /\ LET c == procConn[p]
       IN /\ lockConn' = IF lockConn = c THEN NoConn ELSE lockConn
          /\ connOwner' = [connOwner EXCEPT ![c] = Pooled]
          /\ procConn' = [procConn EXCEPT ![p] = NoConn]
          /\ procState' = [procState EXCEPT ![p] = "idle"]
          /\ UNCHANGED <<runs, succeeded, failed, startedRun, crashedMidRun>>

\* Process crashes mid-claim, mid-run, mid-unlock, or mid-terminate: its TCP connection closes and Postgres drops
\* the session advisory lock held by that connection.
Crash(p) ==
    /\ procState[p] \in {"claiming", "running", "unlocking", "terminating"}
    /\ LET c == procConn[p]
       IN /\ lockConn' = IF c # NoConn /\ lockConn = c THEN NoConn ELSE lockConn
          /\ connOwner' = IF c # NoConn THEN [connOwner EXCEPT ![c] = Pooled] ELSE connOwner
          /\ procConn' = [procConn EXCEPT ![p] = NoConn]
          /\ procState' = [procState EXCEPT ![p] = "crashed"]
          /\ crashedMidRun' = IF startedRun[p] THEN crashedMidRun + 1 ELSE crashedMidRun
          /\ startedRun' = [startedRun EXCEPT ![p] = FALSE]
          /\ UNCHANGED <<runs, succeeded, failed>>

\* Supervisor restarts a crashed server process into idle state.
Restart(p) ==
    /\ procState[p] = "crashed"
    /\ procState' = [procState EXCEPT ![p] = "idle"]
    /\ UNCHANGED <<procConn, connOwner, lockConn, runs, succeeded, failed, startedRun, crashedMidRun>>

\* Terminal idle step once the bounded run budget is reached and every process is cleanly idle.
BudgetReachedIdle ==
    /\ runs = MaxRuns
    /\ \A p \in Procs : procState[p] = "idle"
    /\ UNCHANGED vars

Next ==
    \/ \E p \in Procs, c \in Conns : ReserveConn(p, c)
    \/ \E p \in Procs : ClaimSucceed(p)
    \/ \E p \in Procs : ClaimBusyOrError(p)
    \/ \E p \in Procs : FinishSuccess(p)
    \/ \E p \in Procs : FinishFailure(p)
    \/ \E p \in Procs : UnlockOk(p)
    \/ \E p \in Procs : UnlockRpcFail(p)
    \/ \E p \in Procs : TerminateBackend(p)
    \/ \E p \in Procs : Crash(p)
    \/ \E p \in Procs : Restart(p)
    \/ BudgetReachedIdle

Spec == Init /\ [][Next]_vars

\* ---- Safety Invariants ----

\* At most one process is in the running state at any point in time.
MutualExclusion ==
    Cardinality({p \in Procs : procState[p] = "running"}) <= 1

\* Every running process holds the advisory lock on its own reserved connection,
\* and no pooled idle connection ever holds an advisory lock.
LockMatchesRunner ==
    /\ \A p \in Procs :
        procState[p] = "running" =>
            /\ procConn[p] # NoConn
            /\ lockConn = procConn[p]
            /\ connOwner[procConn[p]] = p
    /\ \A c \in Conns :
        connOwner[c] = Pooled => lockConn # c

\* A crashed process never owns a connection or holds the advisory lock, and any active
\* advisory lock belongs to a live running, unlocking, or terminating process.
NoOrphanedLockAfterCrash ==
    /\ \A p \in Procs :
        procState[p] = "crashed" =>
            /\ procConn[p] = NoConn
            /\ \A c \in Conns : connOwner[c] # p
    /\ lockConn # NoConn =>
        /\ connOwner[lockConn] \in Procs
        /\ procState[connOwner[lockConn]] \in {"running", "unlocking", "terminating"}

\* Accounting bound: runs >= succeeded + failed, and in-flight/crashed-mid-run executions
\* account for every run not yet recorded as succeeded or failed.
AccountingBound ==
    /\ runs >= succeeded + failed
    /\ runs - (succeeded + failed) <=
        Cardinality({p \in Procs : procState[p] = "running"}) + crashedMidRun

====
