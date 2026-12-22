---
name: new-puzzle-type
description: Add a new puzzle type or variant to Multilogic. Use when adding rules, a generator and a playable grid together.
---

# Add a puzzle type

Read the [player contracts](../../../docs/agents/domain.md) and [browser boundary](../../../docs/adr/0002-rust-game.md). Choose a deduction with one solution or a construction that accepts any valid finish. Follow Sudoku for a deduction or Greco-Latin for a construction.

1. Add the rules, solver or validator, generator, rating and hints in `crates/game/src/`. Feed every draw through `Rng`. Extend `Puzzle`, `Instance`, generation and dispatch. Test the same seed twice and check uniqueness or a completed construction in Rust.
2. Add the type to `PUZZLE_TYPES` and `MODULES` under `src/engine/`. Use the existing TypeScript adapters to expose the Rust game. Compare serialized instances, solutions, bands and hints in native and Wasm tests.
3. Extend the play transitions and save checks in Rust. Bind a numeric grid in `src/lib/play/registry.ts` with `Grid` and `makeGame`. For a different input model check both free play and daily routes. Follow the [grid conventions](../../../docs/agents/conventions.md). Include the home illustration, both locales, keyboard behavior and stats.
4. Check [board identity](../../../docs/adr/0001-board-identity.md) and decide how to version the bundle. Generate the bundle with `bun run wasm && bun run pregen`. Compare the old boards before updating fixtures. Add a new live replay and a forced fallback check.
5. Run `bun run check:all`. Request a determinism review and complete [release verification](../../../docs/agents/release.md).
