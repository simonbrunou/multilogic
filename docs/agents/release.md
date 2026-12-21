# Release verification

Run these checks at the commit you intend to ship, inside the [project shell](../../AGENTS.md). Use fresh browser profiles. Keep a copy of the last deployed package for upgrade and rollback tests.

## Local checks

1. Run `bun run check:all`. This runs the type checks, lint, unit coverage, component tests, end-to-end tests and packaged checks. The end-to-end server builds the bundle and app. Keep ports 4173 and 4189 free. A filtered Vitest run needs a positive test count.
2. To exercise the static package separately run `bun run pregen && bun run build && bun run test:release`. The suite starts `bun serve.js` and compares the HTML with `build/index.html`. With an already running local container set `ML_ORIGIN` to its loopback origin for `bun run test:release`. Verify its image and revision separately.
3. Exercise both production recipes after a packaging change. Check the entry document, bundle digest, worker execution, forced fallback, version 3 saves and offline navigation. Verify each asset's status, MIME type and contents. An unknown path can return the HTML entry point.

## Player checks

- Check free play and a dated link for each type. Compare the same seed with [replay](domain.md#replay). Test a hint, a move, undo and reload. Check notes and redo on numeric grids and independent half-cells on Greco-Latin.
- Compare a narrow and a wide viewport in both languages and themes. Tab into a grid, navigate by arrow and check focus and accessible names. Report the browsers used under [conventions](conventions.md).
- Start with unfinished and solved saves on the previous build. Keep two tabs open on one origin. Install the candidate, defer the update and keep playing. Accept in the other tab. Check both versions after reload, the stored moves, stats, hints and preferences. Repeat with the old package as the next update. Try a deep link while offline after each install.

Follow [merge authority](../../AGENTS.md#merge-authority) for review, CI, conflict and deployment checks. Relate the served assets to the deployed commit before reporting success.
