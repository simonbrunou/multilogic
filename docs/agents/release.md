# Release verification

Run these checks at the commit you intend to ship, inside the [project shell](../../AGENTS.md). Use fresh browser profiles. Keep a copy of the last deployed package for upgrade and rollback tests.

## Local checks

1. Run `bun run check:all`. This runs the Rust checks, builds Wasm and runs type checks, lint, unit coverage, component tests, development startup, end-to-end tests and packaged checks. The end-to-end server builds the bundle and app. Keep ports 4173, 4189 and 4196 free. A filtered Vitest run needs a positive test count.
2. To exercise the static package separately run `bun run wasm && bun run pregen && bun run build && bun run test:release`. The suite starts `bun serve.js` and compares the HTML with `build/index.html`. With an already running local container set `ML_ORIGIN` to its loopback origin for `bun run test:release`. Verify its image and revision separately.
3. Exercise both production recipes after a packaging change. Check the entry document, bundle digest, worker execution, forced fallback, version 3 saves and offline navigation. Verify each asset's status, MIME type and contents. For Wasm, check the MIME type, first four bytes and compilation. An HTML response with status 200 is a failure.
4. Set `ML_PREVIOUS_BUILD` to an absolute path to the previous `build/` directory and run `bun run test:upgrade`. The two packages need distinct versions. The tests switch the files served on port 4197 with the candidate's server. For offline checks they stop that server and require a refused connection before opening the games. They cover first installation, a deferred update, two tabs, offline links and rollback. They also replace a missing, corrupt or empty Wasm module at the same URL and check recovery.
5. To measure worker startup and generation together run `bun run bench:workers` with port 4195 free. Each row uses a new worker after one initial game on the same origin. The command checks the 25 [replay inputs](domain.md#replay) and reports durations in milliseconds. It accepts package roots containing `serve.js` and `build/` as arguments. A timeout has no result. Report it separately.

For the full comparison run `bun run bench:workers --matrix` after building the app. It runs the native replay binary on 290 [inputs](../../tests/release/seed-matrix.ts). It checks their combined digest against TypeScript revision `93ba9d0` before comparing each Chromium worker reply with the native result. Pass package roots after `--matrix` to check several builds in order. The [experiment report](../../benchmarks/results.md) gives the measurement method.

## Player checks

- Check free play and a dated link for each type. Compare the same seed with [replay](domain.md#replay). Test a hint, a move, undo and reload. Check notes and redo on numeric grids and independent half-cells on Greco-Latin.
- Compare a narrow and a wide viewport in both languages and themes. Tab into a grid, navigate by arrow and check focus and accessible names. Report the browsers used under [conventions](conventions.md).
- Start with unfinished and solved saves on the previous build. Keep two tabs open on one origin. Install the candidate, defer the update and keep playing. Accept in the other tab. Check both versions after reload, the stored moves, stats, hints and preferences. Repeat with the old package as the next update. Try a deep link while offline after each install. Start a daily on the candidate as well. Make a move before rollback, another on the older version and one after upgrading again. Verify that all three moves survive an offline reload.

## Upgrading a first-install tab

The pre-Wasm app could miss the reload when the tab that installed it accepted its first update. If the update button stays disabled after acceptance, reload the tab once. Keep the site's data. With a Wasm build as the previous package, the test requires automatic reload.

The forward tests check a saved Sudoku move offline. On the same UTC day, reloading the daily opened through the list restores that move. After midnight UTC that URL opens the new puzzle. Use a dated link such as `/daily/sudoku#sudoku:2026-12-20` to return to the unfinished puzzle.

Follow [merge authority](../../AGENTS.md#merge-authority) for review, CI, conflict and deployment checks. Relate the served assets to the deployed commit before reporting success.
