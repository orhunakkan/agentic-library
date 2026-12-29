---- MODULE Sync ----
EXTENDS Naturals, FiniteSets

\* Multi-device reading/listening place sync protocol modeled after:
\*   - src/client/features/sync/outbox.ts (per-key latest-write outbox + dropUnchanged)
\*   - src/client/features/sync/merge.ts (client merge on pull, server wins ties)
\*   - src/server/sync/store.ts (saveBatch upsert guarded by reading_places.at < excluded.at)

CONSTANTS
    Devices,    \* Finite set of client devices (e.g. {d1, d2})
    Positions,  \* Finite set of book positions (e.g. {p1, p2})
    MaxTime     \* Upper bound on logical edit timestamps (e.g. 3)

VARIABLES
    local,          \* [Devices -> Place]: each device's local saved place
    outbox,         \* [Devices -> Place \cup {None}]: bounded 1-slot per-key offline outbox
    inFlight,       \* SUBSET Msg: unordered network channel (reordering, drops, duplicates)
    server,         \* Place: authoritative Postgres row in reading_places / listening_places
    prevServerAt,   \* Nat: server.at before the previous step (checks monotonicity)
    accepted,       \* SUBSET Place: every place ever accepted by the server
    polled          \* [Devices -> BOOLEAN]: whether device has polled since the latest server/local change

vars == <<local, outbox, inFlight, server, prevServerAt, accepted, polled>>

None == [pos |-> "none", at |-> 0]

EmptyPlace == [pos |-> "none", at |-> 0]

Place == {[pos |-> p, at |-> t] : p \in Positions, t \in 1..MaxTime} \cup {EmptyPlace}

Msg == [dev : Devices, pos : Positions, at : 1..MaxTime]

TypeOK ==
    /\ local \in [Devices -> Place]
    /\ outbox \in [Devices -> Place]
    /\ inFlight \subseteq Msg
    /\ server \in Place
    /\ prevServerAt \in 0..MaxTime
    /\ accepted \subseteq Place
    /\ polled \in [Devices -> BOOLEAN]

Init ==
    /\ local = [d \in Devices |-> EmptyPlace]
    /\ outbox = [d \in Devices |-> None]
    /\ inFlight = {}
    /\ server = EmptyPlace
    /\ prevServerAt = 0
    /\ accepted = {}
    /\ polled = [d \in Devices |-> TRUE]

\* A device records a newer local reading/listening place offline and queues it in its outbox.
\* Each device's own clock advances strictly (t > local[d].at), while distinct devices may pick
\* the same timestamp t (modeling clock skew and concurrent equal-timestamp tie writes).
\* Matches outbox.ts: held.set(key, item) replaces any older held write for the same key.
LocalEdit(d, p, t) ==
    /\ t \in (local[d].at + 1)..MaxTime
    /\ LET entry == [pos |-> p, at |-> t]
       IN /\ local' = [local EXCEPT ![d] = entry]
          /\ outbox' = [outbox EXCEPT ![d] = entry]
          /\ polled' = [polled EXCEPT ![d] = FALSE]
          /\ prevServerAt' = server.at
          /\ UNCHANGED <<inFlight, server, accepted>>

\* A device flushes its outbox entry into the network channel (may retry if still held).
SendFromOutbox(d) ==
    /\ outbox[d] # None
    /\ LET msg == [dev |-> d, pos |-> outbox[d].pos, at |-> outbox[d].at]
       IN /\ msg \notin inFlight
          /\ inFlight' = inFlight \cup {msg}
          /\ prevServerAt' = server.at
          /\ UNCHANGED <<local, outbox, server, accepted, polled>>

\* The network drops an in-flight message before it reaches the server; outbox retains it for retry.
DropInFlight(m) ==
    /\ m \in inFlight
    /\ inFlight' = inFlight \ {m}
    /\ prevServerAt' = server.at
    /\ UNCHANGED <<local, outbox, server, accepted, polled>>

\* Server handles saveBatch for message m (src/server/sync/store.ts):
\*   on conflict ... do update ... where reading_places.at < excluded.at
\* On equal timestamps (server.at = m.at), wins is FALSE so the first write accepted by the server stays.
\* On HTTP 200, client outbox drops the held item only if unchanged (dropUnchanged in outbox.ts).
\* Parameter keepInFlight = TRUE models duplicate network delivery (message stays deliverable again).
DeliverToServer(m, keepInFlight) ==
    /\ m \in inFlight
    /\ LET place == [pos |-> m.pos, at |-> m.at]
           wins  == server.at < m.at
       IN /\ prevServerAt' = server.at
          /\ server' = IF wins THEN place ELSE server
          /\ accepted' = IF wins THEN accepted \cup {place} ELSE accepted
          /\ polled' = IF wins THEN [d \in Devices |-> FALSE] ELSE polled
          /\ outbox' = IF outbox[m.dev] = place
                       THEN [outbox EXCEPT ![m.dev] = None]
                       ELSE outbox
          /\ inFlight' = IF keepInFlight THEN inFlight ELSE inFlight \ {m}
          /\ UNCHANGED local

\* A device pulls the server's current state and runs merge.ts:
\*   - If server.at >= local.at (and server has a place), local adopts server (server wins ties).
\*   - If local.at > server.at, local keeps its newer place and pushes it to the outbox.
Poll(d) ==
    /\ prevServerAt' = server.at
    /\ IF server.at > 0 /\ ~(local[d].at > server.at)
       THEN /\ local' = [local EXCEPT ![d] = server]
            /\ polled' = [polled EXCEPT ![d] = TRUE]
            /\ UNCHANGED outbox
       ELSE IF local[d].at > server.at
       THEN /\ outbox' = IF outbox[d] = None \/ local[d].at > outbox[d].at
                         THEN [outbox EXCEPT ![d] = local[d]]
                         ELSE outbox
            /\ polled' = [polled EXCEPT ![d] = TRUE]
            /\ UNCHANGED local
       ELSE /\ polled' = [polled EXCEPT ![d] = TRUE]
            /\ UNCHANGED <<local, outbox>>
    /\ UNCHANGED <<inFlight, server, accepted>>

Next ==
    \/ \E d \in Devices, p \in Positions, t \in 1..MaxTime : LocalEdit(d, p, t)
    \/ \E d \in Devices : SendFromOutbox(d)
    \/ \E m \in inFlight : DropInFlight(m)
    \/ \E m \in inFlight : DeliverToServer(m, FALSE)
    \/ \E m \in inFlight : DeliverToServer(m, TRUE)
    \/ \E d \in Devices : Poll(d)

Spec == Init /\ [][Next]_vars

\* ---- Safety Invariants ----

\* Server timestamp never decreases across any step.
MonotonicServerTimestamp == server.at >= prevServerAt

\* Once a write with timestamp t is accepted by the server, no write with timestamp <= t can replace it.
NoOlderOverwrite ==
    /\ \A m \in accepted : server.at >= m.at
    /\ (server.at = 0 \/ server \in accepted)
    /\ \A a, b \in accepted : a.at = b.at => a = b

\* Whenever all outboxes and in-flight messages are empty and every device has polled the server,
\* all devices agree with the server on the highest-timestamp place.
Quiescent ==
    /\ \A d \in Devices : outbox[d] = None
    /\ inFlight = {}
    /\ \A d \in Devices : polled[d] = TRUE

ConvergenceWhenQuiescent ==
    Quiescent =>
        /\ \A d \in Devices : local[d] = server
        /\ \A m \in accepted : server.at >= m.at

====
