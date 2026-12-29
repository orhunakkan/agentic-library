---- MODULE DeployPoller ----
EXTENDS Naturals, Sequences, FiniteSets

\* Deploy poller & promotion state machine modeled after:
\*   - scripts/deploy/decide.ts (newestOf, decide, verdict, ciStateOf, readDeployRecord, recordFacts)
\*   - scripts/deploy/poll.ts (flock -n serialization, dev-then-production loop, non-atomic
\*     ReadRequests -> Decide -> SetStatus -> RunDeploy, deployed.jsonl append, torn-line crash handling)
\*   - .github/rulesets/main-history.json (refs/heads/main deletion & non_fast_forward protection, bypass_actors: [])

CONSTANTS
    MainCommits,    \* Commits on main (static: protected by .github/rulesets/main-history.json)
    OffMainCommits, \* Commits not on main (relationToMain \in {"ahead", "diverged"})
    MaxRequests     \* Upper bound on queued deployment requests for finite checking (e.g. 4)

VARIABLES
    ci,             \* [MainCommits -> {"pending", "passed", "failed"}]: GitHub Actions ci.yml status
    rerunUsed,      \* BOOLEAN: whether a CI re-run (failed -> pending -> passed/failed) has occurred
    reqs,           \* Seq(Request): queued GitHub deployment requests; index is monotonic request id
    supersededIds,  \* SUBSET (1..MaxRequests): request ids superseded at ReadRequests snapshot time
    flockHeld,      \* BOOLEAN: whether a poller pass currently holds the flock -n lock
    nextEnv,        \* {"dev", "production", "done"}: next environment in poll.ts's ENVIRONMENTS loop under flock
    pass,           \* Current in-progress pollEnvironment step under flock (NoPass or read/decided/status_set record)
    activeDeploys,  \* SUBSET (1..MaxRequests): set of currently executing deploy script runs
    devDeployed,    \* SUBSET MainCommits: commits with a valid dev entry in deployed.jsonl (recordFacts.devSucceeded)
    liveSha,        \* [Envs -> MainCommits \cup {NoSha}]: most recent valid entry per env in deployed.jsonl (recordFacts.liveSha)
    deployedIds,    \* SUBSET (1..MaxRequests): every request id for which agentic-library-deploy was spawned
    deployedGreen   \* SUBSET (1..MaxRequests): deployed request ids whose commit had ci[sha] = "passed" at Decide time

vars == <<ci, rerunUsed, reqs, supersededIds, flockHeld, nextEnv, pass, activeDeploys, devDeployed, liveSha, deployedIds, deployedGreen>>

Commits == MainCommits \cup OffMainCommits
Envs == {"dev", "production"}
CiStates == {"pending", "passed", "failed"}
ReqStatuses == {"waiting", "in_progress", "deployed", "already_deployed", "refused", "superseded", "failed"}
Actions == {"refuse", "wait", "already_deployed", "deploy"}

Request == [env : Envs, sha : Commits, status : ReqStatuses]

NoSha == "none"
NoPass == [phase |-> "none"]

PassStates ==
    {NoPass}
    \cup [phase : {"read"}, env : Envs, target : 1..MaxRequests, older : SUBSET (1..MaxRequests)]
    \cup [phase : {"decided"}, env : Envs, target : 1..MaxRequests, older : SUBSET (1..MaxRequests),
          action : Actions, green : BOOLEAN]
    \cup [phase : {"status_set"}, env : Envs, target : 1..MaxRequests, green : BOOLEAN]

MaxSet(S) == CHOOSE x \in S : \A y \in S : x >= y

WaitingFor(e) == { i \in 1..Len(reqs) : reqs[i].env = e /\ reqs[i].status = "waiting" }

NextEnvAfter(e) == IF e = "dev" THEN "production" ELSE "done"

TypeOK ==
    /\ ci \in [MainCommits -> CiStates]
    /\ rerunUsed \in BOOLEAN
    /\ reqs \in Seq(Request)
    /\ Len(reqs) <= MaxRequests
    /\ supersededIds \subseteq 1..MaxRequests
    /\ flockHeld \in BOOLEAN
    /\ nextEnv \in {"dev", "production", "done"}
    /\ pass \in PassStates
    /\ activeDeploys \subseteq 1..MaxRequests
    /\ devDeployed \subseteq MainCommits
    /\ liveSha \in [Envs -> MainCommits \cup {NoSha}]
    /\ deployedIds \subseteq 1..Len(reqs)
    /\ deployedGreen \subseteq deployedIds

Init ==
    /\ ci = [c \in MainCommits |-> "pending"]
    /\ rerunUsed = FALSE
    /\ reqs = <<>>
    /\ supersededIds = {}
    /\ flockHeld = FALSE
    /\ nextEnv = "dev"
    /\ pass = NoPass
    /\ activeDeploys = {}
    /\ devDeployed = {}
    /\ liveSha = [e \in Envs |-> NoSha]
    /\ deployedIds = {}
    /\ deployedGreen = {}

\* GitHub Actions ci.yml finishes for a push-to-main commit c (passing or failing) (decide.ts:104-108).
CiFinish(c, outcome) ==
    /\ c \in MainCommits
    /\ outcome \in {"passed", "failed"}
    /\ ci[c] = "pending"
    /\ ci' = [ci EXCEPT ![c] = outcome]
    /\ UNCHANGED <<rerunUsed, reqs, supersededIds, flockHeld, nextEnv, pass, activeDeploys, devDeployed, liveSha, deployedIds, deployedGreen>>

\* GitHub Actions CI re-run for a failed main commit that has been requested: failed -> pending -> passed/failed (decide.ts:104-108).
\* Once a commit has passed, ciStateOf always returns "passed" because runs.some(conclusion === 'success') wins.
CiRerun(c) ==
    /\ c \in MainCommits
    /\ ci[c] = "failed"
    /\ ~rerunUsed
    /\ \E i \in 1..Len(reqs) : reqs[i].sha = c
    /\ ci' = [ci EXCEPT ![c] = "pending"]
    /\ rerunUsed' = TRUE
    /\ UNCHANGED <<reqs, supersededIds, flockHeld, nextEnv, pass, activeDeploys, devDeployed, liveSha, deployedIds, deployedGreen>>

\* A new deployment request is created for environment e and commit c.
\* May interleave at any time, including between ReadRequests, Decide, SetStatus, and RunDeploy.
QueueRequest(e, c) ==
    /\ e \in Envs
    /\ c \in Commits
    /\ Len(reqs) < MaxRequests
    /\ reqs' = Append(reqs, [env |-> e, sha |-> c, status |-> "waiting"])
    /\ UNCHANGED <<ci, rerunUsed, supersededIds, flockHeld, nextEnv, pass, activeDeploys, devDeployed, liveSha, deployedIds, deployedGreen>>

\* Step 1 of pollEnvironment (poll.ts:197-198, 234-243): acquire flock (if starting a pass) and snapshot waiting requests for e.
ReadRequests(e) ==
    /\ e \in Envs
    /\ pass = NoPass
    /\ activeDeploys = {}
    /\ IF flockHeld THEN nextEnv = e ELSE (e = "dev" \/ WaitingFor("dev") = {})
    /\ LET waiting == WaitingFor(e)
       IN /\ waiting # {}
          /\ LET newestId == MaxSet(waiting)
                 older == waiting \ {newestId}
             IN /\ flockHeld' = TRUE
                /\ pass' = [phase |-> "read", env |-> e, target |-> newestId, older |-> older]
                /\ nextEnv' = NextEnvAfter(e)
                /\ supersededIds' = supersededIds \cup older
                /\ UNCHANGED <<ci, rerunUsed, reqs, activeDeploys, devDeployed, liveSha, deployedIds, deployedGreen>>

\* Step 2 of pollEnvironment (poll.ts:199-200, decide.ts:81-91): fetch facts and decide action for snapshotted requests.
Decide ==
    /\ flockHeld
    /\ pass.phase = "read"
    /\ LET e == pass.env
           newestId == pass.target
           older == pass.older
           c == reqs[newestId].sha
           onMain == c \in MainCommits
           devSucceeded == c \in devDeployed
           live == liveSha[e]
           green == onMain /\ ci[c] = "passed"
           action ==
               IF ~onMain THEN "refuse"
               ELSE IF ci[c] = "pending" THEN "wait"
               ELSE IF ci[c] = "failed" THEN "refuse"
               ELSE IF e = "production" /\ ~devSucceeded THEN "refuse"
               ELSE IF live = c THEN "already_deployed"
               ELSE "deploy"
           endPass == older = {} /\ action = "wait"
           keepFlock == nextEnv = "production" /\ WaitingFor("production") # {}
       IN /\ pass' = IF endPass
                     THEN NoPass
                     ELSE [phase |-> "decided", env |-> e, target |-> newestId, older |-> older,
                           action |-> action, green |-> green]
          /\ flockHeld' = IF endPass /\ ~keepFlock THEN FALSE ELSE flockHeld
          /\ nextEnv' = IF endPass /\ ~keepFlock THEN "dev" ELSE nextEnv
          /\ UNCHANGED <<ci, rerunUsed, reqs, supersededIds, activeDeploys, devDeployed, liveSha, deployedIds, deployedGreen>>

\* Step 3 of pollEnvironment (poll.ts:173-180, 202-205): apply GitHub deployment statuses.
SetStatus ==
    /\ flockHeld
    /\ pass.phase = "decided"
    /\ LET newestId == pass.target
           older == pass.older
           action == pass.action
           newestStatus ==
               CASE action = "refuse" -> "refused"
                 [] action = "wait" -> "waiting"
                 [] action = "already_deployed" -> "already_deployed"
                 [] action = "deploy" -> "in_progress"
           keepFlock == nextEnv = "production" /\ WaitingFor("production") # {}
       IN /\ reqs' = [i \in 1..Len(reqs) |->
                 IF i \in older THEN [reqs[i] EXCEPT !.status = "superseded"]
                 ELSE IF i = newestId THEN [reqs[i] EXCEPT !.status = newestStatus]
                 ELSE reqs[i]]
          /\ pass' = IF action = "deploy"
                     THEN [phase |-> "status_set", env |-> pass.env, target |-> newestId, green |-> pass.green]
                     ELSE NoPass
          /\ flockHeld' = IF action # "deploy" /\ ~keepFlock THEN FALSE ELSE flockHeld
          /\ nextEnv' = IF action # "deploy" /\ ~keepFlock THEN "dev" ELSE nextEnv
          /\ UNCHANGED <<ci, rerunUsed, supersededIds, activeDeploys, devDeployed, liveSha, deployedIds, deployedGreen>>

\* Step 4 of pollEnvironment (poll.ts:181-183): spawn agentic-library-deploy for the in_progress request.
RunDeploy ==
    /\ flockHeld
    /\ pass.phase = "status_set"
    /\ LET id == pass.target
       IN /\ activeDeploys' = activeDeploys \cup {id}
          /\ deployedIds' = deployedIds \cup {id}
          /\ deployedGreen' = IF pass.green THEN deployedGreen \cup {id} ELSE deployedGreen
          /\ pass' = NoPass
          /\ UNCHANGED <<ci, rerunUsed, reqs, supersededIds, flockHeld, nextEnv, devDeployed, liveSha>>

\* Deploy script exits 0: append a valid JSON line to deployed.jsonl (updating devDeployed/liveSha) and mark deployed (poll.ts:184-194).
FinishDeploySuccess(id) ==
    /\ flockHeld
    /\ id \in activeDeploys
    /\ LET req == reqs[id]
           keepFlock == nextEnv = "production" /\ WaitingFor("production") # {}
       IN /\ devDeployed' = IF req.env = "dev" THEN devDeployed \cup {req.sha} ELSE devDeployed
          /\ liveSha' = [liveSha EXCEPT ![req.env] = req.sha]
          /\ reqs' = [reqs EXCEPT ![id].status = "deployed"]
          /\ activeDeploys' = activeDeploys \ {id}
          /\ flockHeld' = keepFlock
          /\ nextEnv' = IF keepFlock THEN nextEnv ELSE "dev"
          /\ UNCHANGED <<ci, rerunUsed, supersededIds, pass, deployedIds, deployedGreen>>

\* Deploy script exits non-zero: nothing appended to deployed.jsonl; mark request failed (poll.ts:184-194).
FinishDeployFailure(id) ==
    /\ flockHeld
    /\ id \in activeDeploys
    /\ LET keepFlock == nextEnv = "production" /\ WaitingFor("production") # {}
       IN /\ reqs' = [reqs EXCEPT ![id].status = "failed"]
          /\ activeDeploys' = activeDeploys \ {id}
          /\ flockHeld' = keepFlock
          /\ nextEnv' = IF keepFlock THEN nextEnv ELSE "dev"
          /\ UNCHANGED <<ci, rerunUsed, supersededIds, pass, devDeployed, liveSha, deployedIds, deployedGreen>>

\* Poller crashes while appending to deployed.jsonl: torn line is ignored by readDeployRecord
\* (devDeployed and liveSha unchanged), flock is released, and request stays in_progress.
FinishDeployCrashTornLine(id) ==
    /\ flockHeld
    /\ id \in activeDeploys
    /\ activeDeploys' = activeDeploys \ {id}
    /\ flockHeld' = FALSE
    /\ nextEnv' = "dev"
    /\ UNCHANGED <<ci, rerunUsed, reqs, supersededIds, pass, devDeployed, liveSha, deployedIds, deployedGreen>>

\* Terminal idle step once all bounded requests, CI runs, and poller passes have settled.
DoneIdle ==
    /\ Len(reqs) = MaxRequests
    /\ ~flockHeld
    /\ pass = NoPass
    /\ activeDeploys = {}
    /\ \A c \in MainCommits : ci[c] # "pending"
    /\ \A i \in 1..Len(reqs) : reqs[i].status # "waiting"
    /\ UNCHANGED vars

Next ==
    \/ \E c \in MainCommits, outcome \in {"passed", "failed"} : CiFinish(c, outcome)
    \/ \E c \in MainCommits : CiRerun(c)
    \/ \E e \in Envs, c \in Commits : QueueRequest(e, c)
    \/ \E e \in Envs : ReadRequests(e)
    \/ Decide
    \/ SetStatus
    \/ RunDeploy
    \/ \E id \in activeDeploys : FinishDeploySuccess(id)
    \/ \E id \in activeDeploys : FinishDeployFailure(id)
    \/ \E id \in activeDeploys : FinishDeployCrashTornLine(id)
    \/ DoneIdle

Fairness ==
    /\ \A c \in MainCommits : WF_vars(\E outcome \in {"passed", "failed"} : CiFinish(c, outcome))
    /\ \A e \in Envs : WF_vars(ReadRequests(e))
    /\ WF_vars(Decide)
    /\ WF_vars(SetStatus)
    /\ WF_vars(RunDeploy)
    /\ \A id \in 1..MaxRequests : WF_vars(FinishDeploySuccess(id) \/ FinishDeployFailure(id))

Spec == Init /\ [][Next]_vars /\ Fairness

\* ---- Safety Invariants ----

\* Every commit deployed to dev or production is on main and passed CI.
OnlyGreenMainDeploys ==
    \A id \in deployedIds :
        /\ reqs[id].sha \in MainCommits
        /\ ci[reqs[id].sha] = "passed"

\* Every commit deployed had ci[sha] = "passed" at the exact Decide step that authorized it.
NoDeployOfCommitNotGreenAtDecideTime ==
    deployedIds \subseteq deployedGreen

\* Every commit deployed to production already has a valid dev entry in the server's deployed.jsonl.
ProdRequiresDevRecord ==
    \A id \in deployedIds :
        reqs[id].env = "production" => reqs[id].sha \in devDeployed

\* At most one deploy script runs at a time, and only while flock is held.
SingleActiveDeploy ==
    /\ Cardinality(activeDeploys) <= 1
    /\ (activeDeploys # {} => flockHeld)

\* An older request superseded at ReadRequests snapshot time is never deployed.
NoStaleSupersedeDeploy ==
    /\ \A id \in deployedIds : id \notin supersededIds
    /\ \A i \in 1..Len(reqs) :
        reqs[i].status = "superseded" => i \notin deployedIds

\* ---- Liveness Properties ----

\* Every queued request (including one queued mid-pass between ReadRequests and RunDeploy)
\* is eventually processed out of the "waiting" state by a poller pass.
EventuallyProcessed ==
    <>[](\A i \in 1..Len(reqs) : reqs[i].status # "waiting")

====
