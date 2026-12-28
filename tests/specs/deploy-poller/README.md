# Deploy Poller & Promotion Formal Specification

`DeployPoller.tla` models Folio's server-side deploy poller (`scripts/deploy/poll.ts`) and pure decision logic (`scripts/deploy/decide.ts`) across concurrent pushes, GitHub Actions CI lag, `flock`-serialized passes, torn `deployed.jsonl` crashes, and dev-before-production gating.

## Code Mapping

| TLA+ symbol | Implementation |
| --- | --- |
| `MainCommits` / `OffMainCommits` | `relationToMain` from `/compare/main...<sha>` (`identical` / `behind` vs `ahead` / `diverged`) ([decide.ts](../../../scripts/deploy/decide.ts), [poll.ts](../../../scripts/deploy/poll.ts)) |
| `ci[c]` | `ciStateOf(sha, listed)` over `ci.yml` push-to-main workflow runs (`pending`, `passed`, `failed`) ([decide.ts](../../../scripts/deploy/decide.ts)) |
| `AcquireFlock` / `ReleaseFlock` | `underLock()` serializing poller passes via `flock -n` ([poll.ts](../../../scripts/deploy/poll.ts)) |
| `PollEnvironment(e)` | `newestOf(waiting)` + `decide(environment, waiting, facts)` superseding older waiting requests and judging only the newest ([decide.ts](../../../scripts/deploy/decide.ts)) |
| `deployedLog` / `ValidIndices` / `DevSucceeded` / `LiveSha` | `readDeployRecord(text)` skipping malformed/torn JSON lines + `recordFacts(record, environment, sha)` ([decide.ts](../../../scripts/deploy/decide.ts)) |
| `FinishDeploySuccess` / `FinishDeployFailure` / `FinishDeployCrashTornLine` | `act()` executing `agentic-library-deploy`, appending to `deployed.jsonl` on exit 0, or crashing mid-write leaving a torn line ([poll.ts](../../../scripts/deploy/poll.ts)) |

## Checked Invariants

- **`TypeOK`**: Every state variable stays in its modeled domain.
- **`OnlyGreenMainDeploys`**: Every commit deployed to `dev` or `production` is on `main` and has `ci = "passed"`.
- **`ProdRequiresDevRecord`**: Every commit deployed to `production` already has a valid `dev` entry in `deployed.jsonl` (ignoring torn lines).
- **`SingleActiveDeploy`**: At most one deploy runs at a time, and only while `flock` is held.
- **`NoStaleSupersedeDeploy`**: An older waiting request superseded by a newer request for the same environment is never deployed.
- **Deadlock freedom**: Enabled by default in TLC (`CHECK_DEADLOCK TRUE`).

## Running

```sh
pnpm spec:check
```
