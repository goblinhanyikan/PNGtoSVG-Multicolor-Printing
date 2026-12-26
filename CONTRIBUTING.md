# Contributing

Thank you for contributing to PNGtoSVG-Multicolor-Printing. Keep changes focused, verifiable, and aligned with the standalone offline distribution model.

## Core Constraints

- **Zero runtime dependencies:** The generated root `index.html` must work offline, via `file://`, and on GitHub Pages with no external scripts, stylesheets, or network requests.
- **Edit `src/`, not `index.html`:** Regenerate `index.html` with `make build` after modifying any file under `src/`.
- **Preserve localization:** Any user-facing string change must update both `src/i18n/en.js` and `src/i18n/tr.js`.
- **Keep scope narrow:** Separate bug fixes, test additions, documentation updates, and refactors into independent pull requests.

## Local Development

Requires Node.js 22+. See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) and [test/README.md](./test/README.md) for architecture and test details.

```bash
make install   # Install pinned esbuild devDependency
make build     # Regenerate standalone index.html from src/
make ci        # Verify build freshness and run all regression tests
make serve     # Preview locally at http://127.0.0.1:8765/index.html
make open      # Open standalone index.html directly via file://
```

## Commit & Branch Conventions

Use Conventional Commits:

- `fix: ...` for bug fixes
- `feat: ...` for new features
- `test: ...` for test additions or updates
- `docs: ...` for documentation changes
- `refactor: ...` for structural changes with no behavior change
- `chore: ...` for build or tooling updates

Use short descriptive branch names such as `fix/stl-hole-winding` or `test/geometry-export-regressions`.

## Pull Request Checklist

- [ ] Changes are scoped to one problem or goal.
- [ ] `make build` was run if any file under `src/` changed.
- [ ] `make ci` passes locally (`build:check` and all tests).
- [ ] Geometry or export fixes include a deterministic regression fixture in `test/fixtures.mjs`.
- [ ] English and Turkish strings stay in sync for any UI text change.
- [ ] No unrelated formatting or branding changes were introduced.
