# CLAUDE.md

This is the Folio web app, built with TanStack Start, React 19, Postgres, Vitest and Biome, and managed with pnpm.

## Code standards

Follow every rule in [CODE_STANDARDS.md](CODE_STANDARDS.md) in all code you write or change. The rules carry equal weight, and new ones are added there, not here:

@CODE_STANDARDS.md

## Commands

```
pnpm dev                Dev server
pnpm check              Lint, typecheck and unit tests (run before calling a change done)
pnpm test:integration   Integration tests (*.integration.test.ts), against Postgres
pnpm test:browser       Component tests (*.browser.test.tsx) in headless Chromium
pnpm test:all           Unit, integration and component tests, one after another (needs Postgres)
pnpm lint:fix           Apply Biome fixes and formatting
pnpm i18n:extract       Write marked messages into the catalogues in src/locales/
pnpm i18n:todo es de    List the messages a language lacks; pnpm i18n:fill <locale> <file.json> writes them (TRANSLATING.md)
docker compose up -d --wait   Local Postgres for dev and tests
pnpm android:publish check    Google Play: what is on each track (README, "Android app", has the other commands)
cd android && ./gradlew assembleDevDebug bundleProdRelease lintProdRelease   Build and lint the Android app
```

The pre-commit hook in `.githooks/pre-commit` scans the staged diff for secrets with gitleaks (skipped, with a
warning, when neither gitleaks nor Docker is available), then runs Biome on staged files, the typecheck, the repo checks in
`tests/repo/`, and the unit tests related to the staged `.ts` and `.tsx` files (`vitest related`, which needs no
Postgres or Chromium). The pre-push hook in `.githooks/pre-push` runs `pnpm check`, `pnpm test:integration` and
`pnpm test:browser` in full, then `pnpm coverage:changed`, stopping at the first failure. It refuses a push while
tracked files differ from `HEAD` (the tests run on the working tree) or Postgres is down, and skips a push of ref
deletions alone. `git push --no-verify` skips it.

`pnpm coverage:changed` fails a change when tests run under 80% of the `.ts` and `.tsx` lines it adds or edits in
`origin/main..HEAD`, judged on all three suites' `lcov.info` together. Test the lines it lists. When a line can't run
under test, put a `Coverage-exception: <reason>` trailer on a commit in the range, which turns the failure into a
warning.

CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs the same gates on GitHub-hosted runners for every push
to main and every PR, as three parallel jobs and then a changed-line coverage job on their reports. Let the pre-push hook run before a push rather than skipping it: CI
confirms, it isn't where failures should first show up. Watch a run with `gh run watch --exit-status`.

Deploys: when CI passes on main, its last job creates a GitHub Deployment for dev. The poller on the server
([scripts/deploy/poll.ts](scripts/deploy/poll.ts), every 30 seconds) checks the commit for itself and runs
`agentic-library-deploy dev <sha>`. Production is promoted by hand, from a commit dev has run:
`gh workflow run deploy-prod.yml -f sha=<full sha>`, which the poller also checks before it deploys. No GitHub job can
reach the server: don't add self-hosted runners, secrets, or `pull_request_target`/`workflow_run` triggers
(`tests/repo/workflows.test.ts` enforces this).

## Testing

Vitest is the only test tool. Playwright is installed only because Vitest's browser mode drives Chromium through it
(`@vitest/browser-playwright`, used by `pnpm test:browser`). Don't add Playwright tests, configs or scripts. The only
other users are the two hand-run fixture generators, `tests/fixtures/images/generate.ts` and
`tests/fixtures/imports/generate.ts`, which use its Chromium to draw images and print PDFs.

Every test, and every helper that only tests use, lives in `tests/`, never in `src/` or `scripts/`. A test sits at its
module's path without `src/`, in the folder for its kind:

- `tests/unit/`: `*.test.ts` and `*.test.tsx` that need neither Postgres nor a browser. The test for
  `src/server/passwords.ts` is `tests/unit/server/passwords.test.ts`, and the one for `scripts/coverage/ratchet.ts` is
  `tests/unit/scripts/coverage/ratchet.test.ts`.
- `tests/integration/`: `*.integration.test.ts`, run against Postgres, as in
  `tests/integration/server/books/books.integration.test.ts`.
- `tests/component/`: `*.browser.test.tsx`, run in Chromium, as in
  `tests/component/client/features/ask/AskPanel.browser.test.tsx`.
- `tests/repo/`: checks on the repo as a whole, not on one module.
- `tests/support/` for helpers only tests import, `tests/fixtures/` for test data, and `tests/stubs/` for stand-ins
  for outside services.

Import app code as `~/…`, not by a relative path. Run Vitest through the `pnpm` scripts, or pass
`--config tests/vitest.config.ts` (or the integration or browser config). Without it, Vitest silently uses the app's
`vite.config.ts`. `tests/repo/test-layout.test.ts` enforces where tests live.

## Layout

- `src/routes/`: TanStack Start routes. `src/routeTree.gen.ts` is generated, so don't edit it.
- `src/client/`: browser code (components, features, lib, styles)
- `src/server/`: server-only code
- `src/shared/`: code used by both client and server
- `tests/`: every test, in `unit/`, `integration/`, `component/` and `repo/`, with the helpers only tests use
  (`support/`), test fixtures (`fixtures/`), stand-ins for outside services (`stubs/`) and the three Vitest configs
- `db/migrations/`: SQL migrations, applied with `pnpm db:migrate`
- `android/`: the Android app, a Trusted Web Activity that opens the site (Gradle, its own build). Its share types,
  start page and colours must match the web manifest (`tests/repo/android.test.ts`)
- `scripts/`: the production server (`serve.ts`) and tooling for the Android app's releases, the build, CI, coverage, the database, deploys, the
  GitHub repo settings, icons, book ingest, offline files, code running and voices
