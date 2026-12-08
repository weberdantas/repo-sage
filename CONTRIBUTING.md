# Development workflow

## Branches

- `main` is always working. Changes reach it only through pull requests.
- Work happens in short-lived branches, one per deliverable:
  `feat/…`, `fix/…`, `docs/…`, `test/…`, `chore/…` (for example `feat/phase1-custom-tools`).

## Commits

[Conventional Commits](https://www.conventionalcommits.org/), in English:
`feat:`, `fix:`, `test:`, `docs:`, `refactor:`, `chore:`.

## Pull requests

1. Branch from an up-to-date `main`.
2. Run `npm run typecheck` and `npm test` locally. For changes in `python/`, also run
   `uv run ruff check .`, `uv run ruff format --check .`, `uv run pyright` and `uv run pytest` there.
3. Open the PR and fill in the template.
4. Wait for CI to be green, then **squash and merge** and delete the branch.

Changes to agent permissions or secret handling should also pass `npm run check:secrets`
(calls the API, so it is not part of CI).

## Releases

Each finished roadmap phase gets a tag on `main`: `v0.1.0`, `v0.2.0`, …
