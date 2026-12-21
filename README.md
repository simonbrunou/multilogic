# Multilogic

Play Sudoku, Tectonic, Kakuro, Greco-Latin and Yakuso in a browser. Choose a difficulty or share the daily puzzle for a UTC date. The app saves progress on the device and caches the current release for offline play.

If the update button stays disabled in an older tab after you accept the update, reload that tab once. Leave the site's saved data in place. A daily link without a date opens today's puzzle in UTC. After midnight UTC, use the original date to resume an unfinished puzzle, for example `/daily/sudoku#sudoku:2026-12-20`.

The [Rust game](crates/game/src/) runs natively in tests and as WebAssembly in the browser. SvelteKit renders the boards and handles browser events. A worker generates puzzles. Read [why the game and browser are separate](docs/adr/0002-rust-game.md) and [what a shared link preserves](docs/adr/0001-board-identity.md).

## Develop

Enter `nix develop` on x86-64 Linux. Run these commands in the project root.

```sh
bun install --frozen-lockfile
bun run wasm
bun run dev
```

The dev server, JS tests and bundle builder read `target/game.wasm`. Rebuild after each Rust edit. Use `bun run wasm:edit` for repeated local changes and `bun run wasm` for a release build. Both write the same file.

The worker can generate games without the fallback bundle. Run `bun run pregen` before starting the dev server to test fallback too.

1. Reproduce a [player report](docs/agents/domain.md) with `bun run replay sudoku daily 2026-12-20`. Inspect the seed, board, solution, rating and next hint.
2. Run `bun run check:rust` for the native tests, formatter and Clippy. For a smaller check see the [task table](AGENTS.md#start-with-the-player-report).
3. Install Chromium with `bunx playwright install chromium`. Run `bun run check:all` to rebuild and test the app. Follow [release verification](docs/agents/release.md) for upgrades and rollback.

For a repair exercise use a [public case](docs/agents/evaluation.md). For a comparison follow the [private trial protocol](benchmarks/README.md). The [trial results](benchmarks/results.md) separate changes to development practices from changes to the game.

## Deploy

After installing dependencies, run `bun run wasm && bun run pregen && bun run build && bun run serve`. The bundle goes to `static/puzzles.bundle.json` and the static site to `build/`. The server reads `PORT` and defaults to 3000.

Coolify selects [Dockerfile](Dockerfile) or [Railpack](railpack.json) through `build_pack`. Both build the Wasm module in a separate Rust image, generate the fallback bundle and serve the site with `bun serve.js`. Keep the two recipes in sync. [AGENTS.md](AGENTS.md#production-build) describes the version pins and merge checks.
