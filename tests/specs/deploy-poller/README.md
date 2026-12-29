# Deploy Poller & Promotion Formal Specification

`DeployPoller.tla` models Folio's server-side deploy poller (`scripts/deploy/poll.ts`) and pure decision logic (`scripts/deploy/decide.ts`) across concurrent pushes, GitHub Actions CI lag and re-runs, `flock`-serialized non-atomic passes (`ReadRequests` → `Decide` → `SetStatus` → `RunDeploy`) with mid-pass request interleaving, torn `deployed.jsonl` crashes, and dev-before-production gating.

## Code Mapping

| TLA+ symbol | Implementation |
| --- | --- |
| `MainCommits` / `OffMainCommits` | `relationToMain` from `/compare/main...<sha>` (`identical` / `behind` vs `ahead` / `diverged`) ([decide.ts:52-75](../../../scripts/deploy/decide.ts#L52-L75), [poll.ts:132-160](../../../scripts/deploy/poll.ts#L132-L160)); static because [.github/rulesets/main-history.json](../../../.github/rulesets/main-history.json) enforces `deletion` and `non_fast_forward` on `refs/heads/main` with `bypass_actors: []` |
| `ci[c]`, `CiFinish`, `CiRerun` | `ciStateOf(sha, listed)` over `ci.yml` push-to-main workflow runs (`pending`, `passed`, `failed`, including `failed` → `pending` → `passed` on CI re-runs) ([decide.ts:104-108](../../../scripts/deploy/decide.ts#L104-L108)) |
| `flockHeld`, `nextEnv` | `underLock()` serializing poller passes via `flock -n` over `ENVIRONMENTS` (`dev`, then `production`) ([poll.ts:221-243](../../../scripts/deploy/poll.ts#L221-L243)) |
| `ReadRequests(e)` | `underLock()` + `waitingRequests(call, repo, environment)` and `newestOf(waiting)` snapshotting waiting requests ([poll.ts:197-198](../../../scripts/deploy/poll.ts#L197-L198), [decide.ts:36-40](../../../scripts/deploy/decide.ts#L36-L40)) |
| `Decide` | `factsAbout(...)` + `decide(environment, waiting, facts)` + `verdict(...)` ([poll.ts:199-200](../../../scripts/deploy/poll.ts#L199-L200), [decide.ts:52-91](../../../scripts/deploy/decide.ts#L52-L91)) |
| `SetStatus` | `act()` posting GitHub deployment statuses (`inactive`, `failure`, `success`, `in_progress`) ([poll.ts:173-180](../../../scripts/deploy/poll.ts#L173-L180), [poll.ts:202-205](../../../scripts/deploy/poll.ts#L202-L205)) |
| `RunDeploy`, `FinishDeploySuccess` / `FinishDeployFailure` / `FinishDeployCrashTornLine` | `act()` executing `agentic-library-deploy`, appending to `deployed.jsonl` on exit 0, or crashing mid-write leaving a torn line ([poll.ts:181-194](../../../scripts/deploy/poll.ts#L181-L194)) |
| `devDeployed` / `liveSha` | `readDeployRecord(text)` skipping malformed/torn JSON lines + `recordFacts(record, environment, sha)` ([decide.ts:119-137](../../../scripts/deploy/decide.ts#L119-L137)) |

## Main-Branch History Assumption

`MainCommits` and `OffMainCommits` are modeled as static sets because commit ancestry on `refs/heads/main` cannot be rewritten: [.github/rulesets/main-history.json](../../../.github/rulesets/main-history.json) enforces `deletion` and `non_fast_forward` on `refs/heads/main` with `bypass_actors: []`.

## Checked Invariants and Temporal Properties

| Invariant / Property | Verified by |
| --- | --- |
| `TypeOK` | TLC model check (`pnpm spec:check`) |
| `OnlyGreenMainDeploys` | [decide.property.test.ts](../../unit/scripts/deploy/decide.property.test.ts), [decide.test.ts](../../unit/scripts/deploy/decide.test.ts), [mutants.json](mutants.json) (`ignore-ci-failed`) |
| `NoDeployOfCommitNotGreenAtDecideTime` | [decide.property.test.ts](../../unit/scripts/deploy/decide.property.test.ts), [decide.test.ts](../../unit/scripts/deploy/decide.test.ts) |
| `ProdRequiresDevRecord` | [decide.property.test.ts](../../unit/scripts/deploy/decide.property.test.ts), [decide.test.ts](../../unit/scripts/deploy/decide.test.ts), [mutants.json](mutants.json) (`prod-skips-dev-record`) |
| `SingleActiveDeploy` | [poll-lock.test.ts](../../unit/scripts/deploy/poll-lock.test.ts) |
| `NoStaleSupersedeDeploy` | [decide.property.test.ts](../../unit/scripts/deploy/decide.property.test.ts), [decide.test.ts](../../unit/scripts/deploy/decide.test.ts), [mutants.json](mutants.json) (`deploy-superseded-request`) |
| `EventuallyProcessed` (liveness) | [decide.property.test.ts](../../unit/scripts/deploy/decide.property.test.ts), TLC liveness check (`pnpm spec:check`) |
| Deadlock freedom | TLC default `CHECK_DEADLOCK TRUE` |

## Running

```sh
pnpm spec:check
```
