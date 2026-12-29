# Contributing to Folio

Thanks for helping. This guide gets you from a clone to a passing test suite, and says how a pull request is tested
and merged.

## Before you start

- **Small fixes**, such as a typo, a broken link or a clear bug, can go straight to a pull request.
- **For a larger change**, open an issue first, so the approach can be agreed before you spend time on it.
- **Security problems** go through [SECURITY.md](SECURITY.md), never into a public issue.
- **Copyright notices** about a book on agenticlibrary.app go to the site’s
  [Copyright page](https://agenticlibrary.app/copyright), not to an issue.
- **The [Code of Conduct](CODE_OF_CONDUCT.md)** covers this repository’s issues, pull requests and other GitHub spaces.
  Using agenticlibrary.app is covered by its [Terms](https://agenticlibrary.app/terms).

## Setup

1. Follow the [quick start in the README](README.md#quick-start). It installs the dependencies, starts Postgres with
   both local databases, and makes your first account.
2. Install the browser that the component tests run in:

   ```sh
   pnpm exec playwright install --with-deps chromium
   ```

   `--with-deps` installs the system libraries Chromium needs, which may ask for your password. Leave it out if they’re
   already there.
3. Install Postgres 18’s command-line client, which the backup restore check’s integration test runs (`pg_dump`,
   `pg_restore` and `psql`). On Ubuntu 26.04 that’s `sudo apt install postgresql-client`; elsewhere, the
   `postgresql-client-18` package from [the PostgreSQL apt repository](https://wiki.postgresql.org/wiki/Apt).
4. Only to change the Android app in `android/`: install a JDK, 21 or newer, and the Android SDK, both of which come
   with Android Studio. Nothing else in the repository needs them. See
   [Android app in the README](README.md#android-app).
5. Optionally, turn on the git hooks. The pre-commit hook scans the staged changes for secrets, then runs Biome, the
   typecheck, the repo checks in `tests/repo/`, and the unit tests related to the staged `.ts` and `.tsx` files (a
   second or two; a commit of docs alone runs none). The commit-msg hook (`.githooks/commit-msg`) checks staged files
   against `.github/CODEOWNERS` and refuses commits touching protected contract paths (`/tests/e2e/`,
   `/tests/playwright.config.ts`, `/tests/specs/`) without a `Contract-change: <reason>` trailer. The pre-push hook runs
   `pnpm check`, `pnpm spec:check` (when Java is available), `pnpm test:integration`, `pnpm test:browser`,
   `pnpm test:e2e:smoke`, and then `pnpm coverage:changed`, so it needs Postgres running and a working tree with no
   uncommitted changes to tracked files. `git push --no-verify` skips it.

   ```sh
   git config core.hooksPath .githooks
   ```

**If port 5432 is already taken**, for example by a Postgres you already run, start the local one on another port:

```sh
FOLIO_DB_PORT=55432 docker compose up -d --wait
```

Then change the port in `DATABASE_URL` in your `.env` to `55432`. The integration tests default to port 5432, so give
them the test database’s address on the same line:

```sh
DATABASE_URL=postgres://postgres:postgres@127.0.0.1:55432/agentic_test pnpm test:integration
```

Don’t `export` it: `pnpm dev` would then use `agentic_test`, which the integration tests wipe, because a variable
already set wins over `.env`.

Compose is optional: your own Postgres 18 with an `agentic_dev` and an `agentic_test` database works too. The
integration tests run eight files at once, each against its own `agentic_w<n>_test` database, which they create through
`agentic_test` the first time, so the user in `DATABASE_URL` needs to be allowed to create databases.

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` | The dev server, at http://localhost:3000 |
| `pnpm check` | Lint, typecheck and unit tests |
| `pnpm test:browser` | Component tests, in headless Chromium |
| `pnpm test:integration` | Integration tests, against `agentic_test` |
| `pnpm test:e2e` | Full Playwright end-to-end journeys against the built app, Postgres and local stubs |
| `pnpm test:e2e:smoke` | Fast `@smoke` subset of Playwright end-to-end journeys |
| `pnpm test:properties:explore` | Explore unit property-based suites with `FC_SEED=random` and 2,000 runs per property |
| `pnpm spec:check` | TLC model-checking of formal TLA+ specifications in `tests/specs/` |
| `pnpm test:all` | Unit, integration and component tests, one after another |
| `pnpm coverage:changed` | Check that tests run 80% of the lines your change adds or edits, after the three suites |
| `pnpm lint:fix` | Apply Biome’s fixes and formatting |
| `pnpm db:migrate` | Apply the migrations in `db/migrations/` |
| `pnpm i18n:extract` | Update the message catalogues in `src/locales/` from the text marked for translation |
| `docker compose down -v` | Stop the local Postgres and delete both databases, to start again from nothing |
| `docker build -t folio:local .` | Build the production image, to check a change to the `Dockerfile` |

## Code standards

Follow [CODE_STANDARDS.md](CODE_STANDARDS.md). In short:

- descriptive names: a one-letter name only next to where it’s used, or for the few meanings the file lists;
- no `any`: use a specific type, or `unknown` narrowed before use;
- comments are `/** … */` blocks, never `//` or `/* */`, apart from tool directives. `tests/repo/comments.test.ts`
  enforces this.

Coding agents read [AGENTS.md](AGENTS.md), which points them to the same rules.

## Tests

Write the test before the code, and start a bug fix with a test that reproduces the bug, as
[CODE_STANDARDS.md](CODE_STANDARDS.md#tests) says. For every new or changed test, run a **break-it (failing-first)
check**: verify the test fails when the line of code it guards is intentionally broken (or before the fix is applied),
and record which line was broken, which test failed, and with what error message in the pull request’s **Break-it
check** section.

Vitest runs the unit, integration and component suites below. Every test lives in `tests/`, never beside the
code in `src/` or `scripts/`, at its module’s path without `src/`, in the folder for its kind:

- **Unit tests** are `*.test.ts` (or `*.test.tsx`) in `tests/unit/`, and need neither Postgres nor a browser. The test
  for `src/server/passwords.ts` is `tests/unit/server/passwords.test.ts`, and the one for `scripts/coverage/ratchet.ts`
  is `tests/unit/scripts/coverage/ratchet.test.ts`. Property-based suites (`*.property.test.ts`, written with
  `fast-check`) live alongside them to check invariants across arbitrary generated inputs. All property assertions go
  through `assertProperty` (`tests/support/shared/arbitraries.ts`) with a fixed default seed
  (`DEFAULT_FC_SEED = 20261228` in `tests/support/shared/fast-check-setup.ts`) so runs are deterministic; failures print
  a copy-pasteable `FC_SEED=... FC_PATH="..."` replay command, and `pnpm test:properties:explore` runs all unit
  property suites with `FC_SEED=random` and `FC_NUM_RUNS=2000`. **A property failure is never a flake — replay the
  printed seed, fix the bug, and add the shrunk counterexample to the property's `examples` array so it is checked on
  every run.** `pnpm check` runs them.
  `pnpm test:integration` runs the ones in `tests/unit/server/` again, so that they count towards the server’s coverage.
- **Integration tests** are `*.integration.test.ts` in `tests/integration/`, as in
  `tests/integration/server/books/books.integration.test.ts` (including Postgres-backed property suites such as
  `*.property.integration.test.ts`), run by `pnpm test:integration` against a real Postgres.
  Files run in parallel, each worker against a database of its own whose schema the run drops and re-creates once.
  Write them with `it` and `raw` from `tests/support/server/db-test.ts`, which starts every test with every table
  empty, so don’t truncate tables or migrate in a test file.
- **Component tests** are `*.browser.test.tsx` in `tests/component/`, as in
  `tests/component/client/features/ask/AskPanel.browser.test.tsx`, run by `pnpm test:browser` in headless Chromium.
  Render with `mount` from `tests/support/client/mount.ts`, or `mountAt` from `tests/support/client/router.tsx` inside
  a router; test a React hook with `mountHook` (or `mountHookAt`), which hands back its latest result.
- **End-to-end tests** are `*.e2e.test.ts` in `tests/e2e/`, run by Playwright via `pnpm test:e2e` (or the fast
  `@smoke` subset via `pnpm test:e2e:smoke`). `tests/e2e/run.ts` builds `dist/` only when stale, starts the production
  server against an isolated `*_e2e_test` Postgres database, and routes all external services (AI providers, OIDC,
  Readwise, metadata, feeds) to hermetic local stubs so no test hits the network. Each test seeds its own isolated user
  rather than sharing accounts, locates elements by ARIA role or label (`getByRole`, `getByLabel`), and uses Playwright
  auto-waiting assertions with zero `waitForTimeout` calls. On failure, Playwright keeps traces under
  `.vitest/e2e-results/`; open one with `pnpm exec playwright show-trace <path>`.
- **Formal specifications** live in `tests/specs/` (`<name>/<Module>.tla` + `<Module>.cfg`), model-checked with TLC via
  `pnpm spec:check` (requiring JDK 21; downloads and SHA-256-verifies the pinned `tla2tools.jar` into `.cache/tla/`).
- **Repo checks** in `tests/repo/` check the repo as a whole rather than one module, such as the comment rule and the
  import boundaries. `pnpm check` runs them with the unit tests, and so does the pre-commit hook.

Helpers that only tests import go in `tests/support/`, test data in `tests/fixtures/`, and stand-ins for outside
services in `tests/stubs/`. Import app code as `~/…`, not by a relative path. `tests/repo/test-layout.test.ts` fails
when a test or a test helper is anywhere else.

The three Vitest configs are in `tests/` too. Run Vitest through the `pnpm` scripts, or name a config when you run it
yourself, as in `pnpm exec vitest run --config tests/vitest.config.ts tests/unit/server/auth.test.ts` (or
`tests/vitest.integration.config.ts`, or `tests/vitest.browser.config.ts`). With no config at the repo root, a bare
`vitest` doesn’t fail: it quietly loads the app’s `vite.config.ts`, which has none of the test settings, so `.only`
is allowed, the order isn’t shuffled and mocks aren’t restored.

`.only` fails the run, so to focus a test, use a file path or `-t "<name>"`. Unit and integration tests run in a
shuffled order; when one fails only sometimes, replay the order with the seed the run printed: `--sequence.seed=<seed>`.

A test that checks a whole generated document, such as a Markdown export, compares it with a snapshot: inline
(`toMatchInlineSnapshot`) when it reads well in the test, or a file in `__snapshots__/` (`toMatchFileSnapshot`) when
it's long. When you change the output on purpose, run the test with `-u` and review every snapshot change in the diff.
Never run `-u` just to make a failure go away, and keep the focused checks (escaping, ordering, edge cases) as plain
assertions.

In a component test, find elements by role and accessible name first (`getByRole('button', { name: 'Save' })`), which
checks what a screen reader gets as well. When you find one any other way, by test id, label or text, assert its role
and name explicitly with `toHaveRole` and `toHaveAccessibleName`, or say in a `/** … */` note why it has none, as for
plain text.

Check a screen with axe in its component test: `await expectNoAxeViolations()` from `tests/support/client/axe.ts` runs
the WCAG A and AA rules over the page, Base UI's popups included. A test that doesn't import
`~/client/styles/app.css` sees the browser's own colours and sizes, so colour contrast says little there and target
sizes aren't checked. Every page has a check with the CSS loaded: [tests/repo/axe-pages.test.ts](tests/repo/axe-pages.test.ts)
fails when neither a page's route test (its path under `src/routes/`, under `tests/component/routes/`) nor the test
its list names for the page's screen loads the CSS and makes the check, so a new page needs one too. A closed popup
isn't in the page, so a page's check misses it: every file under `src/client/` that renders a Base UI popup, a
`<dialog>`, or an element with a dialog or menu role needs a check with the popup open, in its own component test or in
the test the same repo test's `POPUP_TESTS` names, by file and title, so a new popup needs one too. Skip a rule only in
that one check, with a reason that names its follow-up issue (`#123`), written out in the call, which the same test
checks. `useForcedColors()` from `tests/support/client/forced-colors.ts` shows the page as a Windows contrast theme
would, and `useMoreContrast()` from `tests/support/client/more-contrast.ts` as a system set to more contrast would.

### Checking with a screen reader

axe finds what can be checked by rule, not whether a page makes sense read aloud. When a change touches the reader or
a form, go through it with a screen reader before you open the pull request: NVDA with Firefox on Windows, and
VoiceOver with Safari on a Mac, iPhone or iPad. Say in the pull request which you used. For each, check that:

- [ ] **Signing in**: the username and password fields are announced by name, an error is read out when the form comes
      back with one, and focus lands somewhere sensible after signing in.
- [ ] **Opening a book**: from the library, the book's page and its Read link are announced by name, and the reader
      opens with the chapter's heading reachable by heading navigation (NVDA `H`, VoiceOver rotor).
- [ ] **Turning pages**: the next and previous page links say where they go, the page label ("Page 2 of 12") is read
      after a turn, and the new page's text is reachable without going back to the top.
- [ ] **Making a highlight**: text can be selected with the keyboard (Shift and the arrows) and the highlight menu
      reached and used; the new highlight is announced, and can be found again in the Highlights tab.
- [ ] **Asking a question**: the Ask panel opens with focus in its field, the answer is read out when it arrives (or
      can be reached right after the question), and its citations are links that say which page they open.

Vitest undoes every `vi.spyOn`, `vi.stubGlobal` and `vi.stubEnv` before each test, so don't clean them up by hand.
Change an env var with `vi.stubEnv`, never by writing to `process.env`. Make stubs in the test or a `beforeEach`: one
made in `beforeAll` or at module level is undone before the first test runs.

When a component test fails, Vitest prints the path of the Playwright trace it kept, in a folder of that run's own
under `.vitest/traces/`. Open it with `pnpm exec playwright show-trace <path>`. A passing test keeps no trace, a new run
clears the traces of runs that have ended, and git ignores `.vitest/`.

Each test command also writes a report you can open in a browser, straight from disk: `.vitest/reports/unit/index.html`
for `pnpm test`, and `integration/` and `browser/` beside it for the other two. It shows every test, its errors and the
run's coverage, and the next run of that command replaces it.

Each command measures coverage on its own side: `pnpm check` the shared and client modules (`coverage/unit`),
`pnpm test:integration` the server and the routes' `.ts` files (`coverage/server`), and `pnpm test:browser` the
components, React hooks and route pages (`coverage/browser`). Coverage floors only go up: `pnpm coverage:ratchet`
raises the floors in all three configs to the coverage the last runs measured, and never lowers one. CI runs every suite on every pull request, so before you push, run all
three and then `pnpm coverage:changed`. With the hooks turned on, the pre-push hook runs all five gates (including
`pnpm test:e2e:smoke`) for you, and `git push --no-verify` skips it.

The floors are suite-wide, so new code is also held to its own measure: tests must run at least 80% of the `.ts` and
`.tsx` lines a change adds or edits. A line counts as covered when any suite runs it. `pnpm coverage:changed` checks
the lines in `origin/main..HEAD` against the three reports the commands above wrote, and lists the ones no test ran.
When a line can't run under test, say why in a trailer on one of the change's commits:

```text
Coverage-exception: PasskeySignIn redirects with window.location.assign, which would move the test page away
```

The trailer turns the failure into a warning that quotes it. A pull request lands on main as one squash commit, whose
message is its commits' messages one after another, so put the trailer at the end of the last commit's message: there
it ends the squash commit's message too, and stays a trailer.

## Translations

Folio's own text is in [Lingui](https://lingui.dev) message catalogues. Mark every piece of text a reader meets,
aria-labels and page titles included (`tests/repo/i18n-unmarked.test.ts` fails on JSX text or a literal label left
unmarked):

- in a component, `const { t } = useLingui()` from `@lingui/react/macro`, then ``t`Save` `` for a prop or a string, and
  `<Trans>` around text that holds elements, such as a link inside a sentence;
- outside a component, ``msg`Save` `` from `@lingui/core/macro`, translated where it's shown with `t(message)`;
- in a route's `head`, ``pageI18n(match.context)._(msg`…`)``.

A page carries only its locale, never its messages. The server loads the locale's catalogue before rendering, the
client entry (`src/client-entry.tsx`) loads it before hydrating, and the root route loads another locale's before a
navigation shows it (`loadMessages` and `pageI18n` in `src/shared/i18n/catalogs.ts`). Each catalogue is a chunk of
its own that the browser fetches once.

Never import a macro in a module Node runs without Vite (`scripts/` and what it imports, such as
`src/server/config.ts`): `tests/repo/node-imports.test.ts` checks this. After changing text, run
`pnpm i18n:extract` and commit `src/locales/`; `tests/repo/i18n-catalogue.test.ts` fails when the catalogues are out of
date.

To check an area, choose **English (Pseudo-Accents)** under Language on your account page, which `pnpm dev` offers to
everyone and a deployed Folio to admins. It shows every translated letter accented and each message bracketed and
longer, `[~Śĩĝń ĩń~]`, so plain English is text that was missed and a missing `]` is text cut off. A component test can
render in it with `mount(ui, { locale: 'en-XA' })`, or `locale: 'en-XA'` in a route test's context, and check with
`untranslatedWords` from `tests/support/client/i18n.ts`.

Writing a translation, the commands that list and fill what a language lacks, the checks each translation passes, the
tone and the glossary are in [TRANSLATING.md](TRANSLATING.md).

A new English string needs its Spanish and German before it lands: `tests/repo/i18n-translations.test.ts` fails without
them, so run `pnpm i18n:todo es de` and `pnpm i18n:fill` after `pnpm i18n:extract`. If you can't write one of the
languages, say so in the pull request and the maintainer fills it before merging. To add a language, follow
[TRANSLATING.md](TRANSLATING.md#adding-a-language): a catalogue is offered only once its language is in `OFFERED_LOCALES`
and every message is translated.

## Migrations

Add a new file, `db/migrations/NNNN_description.sql`, numbered after the last one. Never edit or delete a migration
that has been applied: `pnpm db:migrate` refuses one whose checksum has changed. To drop a column, stop using it in
one release, then drop it in a later one.

## Commits and pull requests

- One change per pull request.
- The pull request’s title uses [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`,
  `docs:`, `refactor:`, `test:`, `chore:`, `style:`), because it becomes the squash commit’s message.
- Update the docs and `.env.example` in the same pull request as the change they describe.
- Never put API keys, real user data or a book’s text in code, fixtures, issues or logs.

## How your pull request is tested and merged

- Every pull request, from a fork or not, runs [CI](.github/workflows/ci.yml) on GitHub-hosted runners, with no
  secrets and a read-only token. A first-time contributor’s run waits until the maintainer approves it.
- The required checks are the parallel CI gate jobs (`Lint, types, unit tests, build, audit`, `Integration tests`,
  `Component tests`, `End-to-end tests`, `Formal specs`, `Contract changes`, `Container image`, and
  `Container image (arm64)`) plus `Changed-line coverage`, which judges the lines your change adds or edits on the three
  coverage reports. Any commit touching a path in `.github/CODEOWNERS` (`/tests/e2e/`, `/tests/playwright.config.ts`,
  `/tests/specs/`) must carry a `Contract-change: <reason>` trailer, enforced locally by `.githooks/commit-msg` and in
  CI by `Contract changes`. Run `pnpm check`, `pnpm test:integration`, `pnpm test:browser` and `pnpm coverage:changed`
  first, and they pass.
- Only the maintainer merges, as a squash.

## AI-assisted pull requests

They’re welcome, and you don’t need to say a tool helped. Whoever opens the pull request must have read and run every
change in it, and must be able to answer review questions about it. Coding agents get their instructions from
[AGENTS.md](AGENTS.md).

Workspace hooks in [.agents/hooks.json](.agents/hooks.json) enforce contract-test approval (`PreToolUse`, covering
both file edits and git commits with staged contract paths) and end-of-turn verification (`Stop`), while
`.githooks/commit-msg` and the `Contract changes` CI check require a `Contract-change: <reason>` trailer on any commit
touching `/tests/e2e/`, `/tests/playwright.config.ts`, or `/tests/specs/`. During authorized updates to those paths,
you can temporarily disable a workspace hook by setting `"enabled": false` on its entry in `.agents/hooks.json`
(for example under `"protect-contracts"`). Always re-enable the hook by removing `"enabled": false` before committing.

## Licence of contributions

A contribution is made under the project’s [MIT licence](LICENSE). There’s no contributor licence agreement and no
sign-off line.
