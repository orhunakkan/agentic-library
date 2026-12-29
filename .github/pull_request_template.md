## What changes, and why

<!-- Link the issue, if there is one. -->

## How it was tested

## Break-it check

For new or changed tests: which line of code did you break on purpose,
which test failed, and with what error message?

## Checklist

- [ ] `pnpm check` passes
- [ ] Tests added or updated, in their folder in `tests/`
- [ ] `pnpm test:integration` and `pnpm test:browser` pass, then `pnpm coverage:changed`
- [ ] Docs and `.env.example` updated, if behaviour or settings changed
- [ ] Migrations only added, never edited
- [ ] No secrets or personal data
- [ ] The title uses [Conventional Commits](https://www.conventionalcommits.org/)

See [CONTRIBUTING.md](https://github.com/orhunakkan/agentic-library/blob/main/CONTRIBUTING.md) for how pull requests are tested and merged.
