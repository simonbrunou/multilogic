---
name: determinism-reviewer
description: Review changes to Rust generation, the TypeScript adapters, worker, seeds or fallback bundle for reproducibility.
tools: Bash, Glob, Grep, Read
model: sonnet
---

Review the diff for changes to [board identity](../../docs/adr/0001-board-identity.md). Keep the review read-only. Report real risks with file and line, affected input, consequence and fix. If clear, name what you checked.

1. Trace the seed through `crates/game/src/rng.rs`, the puzzle module, `src/engine/core/prng.ts` and the worker. Check UTF-16 input, 32-bit arithmetic and the order and number of draws, including retries.
2. Inspect solver order, ties and traversal of unordered collections. Check for dependence on time, locale, system entropy and platform word size.
3. Compare native and Wasm outputs with `tests/compat/replays.json`. Include serialized instances, solutions or construction validation, achieved bands and hints. Name any checks you could only read.
4. Compare the generated bundle and selection with the reference tests. Review changes to `ENGINE_VERSION` in `scripts/pregen.ts` together with the old link and save policy. A baked board can differ from live generation.
