---- MODULE DeployPoller ----
EXTENDS Naturals, Sequences, FiniteSets

\* Deploy poller & promotion state machine modeled after:
\*   - scripts/deploy/decide.ts (newestOf, decide, verdict, readDeployRecord, recordFacts)
\*   - scripts/deploy/poll.ts (flock -n serialization, per-env poll, deployed.jsonl append)

CONSTANTS
    MainCommits,    \* Commits on main (relationToMain \in {"identical", "behind"})
    OffMainCommits, \* Commits not on main (relationToMain \in {"ahead", "diverged"})
    MaxRequests     \* Upper bound on queued deployment requests for finite checking

VARIABLES
    ci,             \* [Commits -> {"pending", "passed", "failed"}]: GitHub Actions ci.yml status
    reqs,           \* Seq(Request): queued GitHub deployment requests; index is monotonic request id
    supersededIds,  \* SUBSET (1..MaxRequests): request ids superseded by a newer request while waiting
    flockHeld,      \* BOOLEAN: whether a poller pass currently holds the flock -n lock
    activeDeploys,  \* SUBSET (1..MaxRequests): set of currently executing deploy script runs
    deployedLog,    \* Seq(LogEntry): server's deployed.jsonl (including torn lines from crashes)
    deployedEvents  \* SUBSET DeployEvent: every deploy script invocation ever started

vars == <<ci, reqs, supersededIds, flockHeld, activeDeploys, deployedLog, deployedEvents>>

Commits == MainCommits \cup OffMainCommits
Envs == {"dev", "production"}
CiStates == {"pending", "passed", "failed"}
ReqStatuses == {"waiting", "in_progress", "deployed", "already_deployed", "refused", "superseded", "failed"}

Request == [env : Envs, sha : Commits, status : ReqStatuses]
LogEntry == [valid : BOOLEAN, env : Envs, sha : Commits]
DeployEvent == [id : 1..MaxRequests, env : Envs, sha : Commits]

NoSha == "none"

MaxSet(S) == CHOOSE x \in S : \A y \in S : x >= y

\* readDeployRecord(text) skips torn or malformed lines (valid = FALSE).
ValidIndices(log) == { k \in 1..Len(log) : log[k].valid }

\* recordFacts: whether dev has a valid successful deploy record for commit c.
DevSucceeded(c) ==
    \E k \in ValidIndices(deployedLog) :
        deployedLog[k].env = "dev" /\ deployedLog[k].sha = c

\* recordFacts: the most recent valid deployed commit for environment e, or NoSha.
LiveSha(e) ==
    LET envIndices == { k \in ValidIndices(deployedLog) : deployedLog[k].env = e }
    IN IF envIndices = {} THEN NoSha ELSE deployedLog[MaxSet(envIndices)].sha

TypeOK ==
    /\ ci \in [Commits -> CiStates]
    /\ reqs \in Seq(Request)
    /\ Len(reqs) <= MaxRequests
    /\ supersededIds \subseteq 1..MaxRequests
    /\ flockHeld \in BOOLEAN
    /\ activeDeploys \subseteq 1..MaxRequests
    /\ deployedLog \in Seq(LogEntry)
    /\ Len(deployedLog) <= MaxRequests
    /\ deployedEvents \subseteq DeployEvent

Init ==
    /\ ci = [c \in Commits |-> "pending"]
    /\ reqs = <<>>
    /\ supersededIds = {}
    /\ flockHeld = FALSE
    /\ activeDeploys = {}
    /\ deployedLog = <<>>
    /\ deployedEvents = {}

\* GitHub Actions ci.yml finishes for commit c (passing or failing).
CiFinish(c, outcome) ==
    /\ c \in Commits
    /\ outcome \in {"passed", "failed"}
    /\ ci[c] = "pending"
    /\ ci' = [ci EXCEPT ![c] = outcome]
    /\ UNCHANGED <<reqs, supersededIds, flockHeld, activeDeploys, deployedLog, deployedEvents>>

\* A new deployment request is created for environment e and commit c.
\* Any still-waiting older request for the same environment is now superseded.
QueueRequest(e, c) ==
    /\ e \in Envs
    /\ c \in Commits
    /\ Len(reqs) < MaxRequests
    /\ LET olderWaiting == { i \in 1..Len(reqs) : reqs[i].env = e /\ reqs[i].status = "waiting" }
       IN /\ reqs' = Append(reqs, [env |-> e, sha |-> c, status |-> "waiting"])
          /\ supersededIds' = supersededIds \cup olderWaiting
          /\ UNCHANGED <<ci, flockHeld, activeDeploys, deployedLog, deployedEvents>>

\* A poller timer tick acquires flock -n (underLock() in poll.ts).
AcquireFlock ==
    /\ ~flockHeld
    /\ flockHeld' = TRUE
    /\ UNCHANGED <<ci, reqs, supersededIds, activeDeploys, deployedLog, deployedEvents>>

\* Poller pass completes and releases flock once no deploy script is active.
ReleaseFlock ==
    /\ flockHeld
    /\ activeDeploys = {}
    /\ flockHeld' = FALSE
    /\ UNCHANGED <<ci, reqs, supersededIds, activeDeploys, deployedLog, deployedEvents>>

\* Poller inspects waiting requests for environment e and applies decide.ts.
\* Older waiting requests are marked superseded; the newest is judged by verdict().
PollEnvironment(e) ==
    /\ flockHeld
    /\ activeDeploys = {}
    /\ e \in Envs
    /\ LET waiting == { i \in 1..Len(reqs) : reqs[i].env = e /\ reqs[i].status = "waiting" }
       IN /\ waiting # {}
          /\ LET newestId == MaxSet(waiting)
                 older == waiting \ {newestId}
                 c == reqs[newestId].sha
                 onMain == c \in MainCommits
                 devOk == DevSucceeded(c)
                 live == LiveSha(e)
                 action ==
                     IF ~onMain THEN "refuse"
                     ELSE IF ci[c] = "pending" THEN "wait"
                     ELSE IF ci[c] = "failed" THEN "refuse"
                     ELSE IF e = "production" /\ ~devOk THEN "refuse"
                     ELSE IF live = c THEN "already_deployed"
                     ELSE "deploy"
                 newestStatus ==
                     CASE action = "refuse" -> "refused"
                       [] action = "wait" -> "waiting"
                       [] action = "already_deployed" -> "already_deployed"
                       [] action = "deploy" -> "in_progress"
             IN /\ (older # {} \/ action # "wait")
                /\ reqs' = [i \in 1..Len(reqs) |->
                       IF i \in older THEN [reqs[i] EXCEPT !.status = "superseded"]
                       ELSE IF i = newestId THEN [reqs[i] EXCEPT !.status = newestStatus]
                       ELSE reqs[i]]
                /\ activeDeploys' = IF action = "deploy" THEN activeDeploys \cup {newestId} ELSE activeDeploys
                /\ deployedEvents' = IF action = "deploy"
                                     THEN deployedEvents \cup {[id |-> newestId, env |-> e, sha |-> c]}
                                     ELSE deployedEvents
                /\ UNCHANGED <<ci, supersededIds, flockHeld, deployedLog>>

\* Deploy script exits 0: append a valid JSON line to deployed.jsonl and mark request deployed.
FinishDeploySuccess(id) ==
    /\ flockHeld
    /\ id \in activeDeploys
    /\ LET req == reqs[id]
       IN /\ deployedLog' = Append(deployedLog, [valid |-> TRUE, env |-> req.env, sha |-> req.sha])
          /\ reqs' = [reqs EXCEPT ![id].status = "deployed"]
          /\ activeDeploys' = activeDeploys \ {id}
          /\ UNCHANGED <<ci, supersededIds, flockHeld, deployedEvents>>

\* Deploy script exits non-zero: nothing appended to deployed.jsonl; mark request failed.
FinishDeployFailure(id) ==
    /\ flockHeld
    /\ id \in activeDeploys
    /\ reqs' = [reqs EXCEPT ![id].status = "failed"]
    /\ activeDeploys' = activeDeploys \ {id}
    /\ UNCHANGED <<ci, supersededIds, flockHeld, deployedLog, deployedEvents>>

\* Poller crashes while appending to deployed.jsonl, leaving a torn line (valid = FALSE)
\* ignored by readDeployRecord, releasing flock, and leaving request in_progress.
FinishDeployCrashTornLine(id) ==
    /\ flockHeld
    /\ id \in activeDeploys
    /\ LET req == reqs[id]
       IN /\ deployedLog' = Append(deployedLog, [valid |-> FALSE, env |-> req.env, sha |-> req.sha])
          /\ activeDeploys' = activeDeploys \ {id}
          /\ flockHeld' = FALSE
          /\ UNCHANGED <<ci, reqs, supersededIds, deployedEvents>>

\* Terminal idle step once all bounded requests, CI runs, and poller passes have settled.
DoneIdle ==
    /\ Len(reqs) = MaxRequests
    /\ ~flockHeld
    /\ activeDeploys = {}
    /\ \A c \in Commits : ci[c] # "pending"
    /\ \A i \in 1..Len(reqs) : reqs[i].status # "waiting"
    /\ UNCHANGED vars

Next ==
    \/ \E c \in Commits, outcome \in {"passed", "failed"} : CiFinish(c, outcome)
    \/ \E e \in Envs, c \in Commits : QueueRequest(e, c)
    \/ AcquireFlock
    \/ ReleaseFlock
    \/ \E e \in Envs : PollEnvironment(e)
    \/ \E id \in activeDeploys : FinishDeploySuccess(id)
    \/ \E id \in activeDeploys : FinishDeployFailure(id)
    \/ \E id \in activeDeploys : FinishDeployCrashTornLine(id)
    \/ DoneIdle

Spec == Init /\ [][Next]_vars

\* ---- Safety Invariants ----

\* Every commit deployed to dev or production is on main and passed CI.
OnlyGreenMainDeploys ==
    \A d \in deployedEvents :
        /\ d.sha \in MainCommits
        /\ ci[d.sha] = "passed"

\* Every commit deployed to production already has a valid dev entry in the server's deployed.jsonl.
ProdRequiresDevRecord ==
    \A d \in deployedEvents :
        d.env = "production" => DevSucceeded(d.sha)

\* At most one deploy script runs at a time, and only while flock is held.
SingleActiveDeploy ==
    /\ Cardinality(activeDeploys) <= 1
    /\ (activeDeploys # {} => flockHeld)

\* An older request superseded by a newer request for the same environment is never deployed.
NoStaleSupersedeDeploy ==
    /\ \A d \in deployedEvents : d.id \notin supersededIds
    /\ \A i \in 1..Len(reqs) :
        reqs[i].status = "superseded" => ~\E d \in deployedEvents : d.id = i

====
