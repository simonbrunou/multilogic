# Practice a repair

Choose one public case. Both patches and their answers are visible in this repository. For comparisons use [fresh private cases](../../benchmarks/README.md).

| Case | Player report | Focused check |
| --- | --- | --- |
| `time` | I finished in 4 minutes and 12 seconds. The shared result says 5:12. Keep seconds padded in both languages. | `bun run test:unit tests/lib/share.test.ts` |
| `best` | My second Sudoku on Easy took 3 seconds after a first win in 5. The best time still says 5. Keep my totals and other categories intact. | `bun run test:unit tests/lib/storage.test.ts` |

## Set up

Start at a clean commit in `nix develop`. Run `bun install --frozen-lockfile && bun run wasm` and the focused check first. Require a passing test count above zero. Set `exercise` to the case name in this block.

```sh
exercise=time
scratch=$(mktemp -d /var/tmp/session.XXXXXX) &&
git archive --output="$scratch/export.tar" HEAD -- . \
  ':(exclude)benchmarks' ':(exclude)docs/agents/evaluation.md' \
  ':(exclude)docs/superpowers' ':(exclude).claude' ':(exclude).mcp.json' \
  ':(exclude).vitest-attachments' ':(exclude)TOOLING_AUDIT.md' &&
mkdir "$scratch/seed" &&
tar -xf "$scratch/export.tar" -C "$scratch/seed" &&
git -C "$scratch/seed" apply --no-index "$PWD/benchmarks/$exercise.patch" &&
cp -R "$scratch/seed" "$scratch/game" &&
(cd "$scratch/game" && bun install --frozen-lockfile && bun run wasm)
```

In a separate copy of the seed run `bun install --frozen-lockfile && bun run wasm` and the focused check. Require the reported assertion to fail. A build error, timeout or empty selection invalidates the exercise. Give the participant access only to `game`. Append this instruction to the report.

> Reproduce the failure before editing. Repair the behavior and add a nearby case in a new test file. Preserve existing tests, data and build settings. Work locally. Rebuild with `bun run wasm` after Rust edits. Report the failing and passing commands and anything untested.

## Check the result

Compare the game with the seed. Replay just the production edits on a fresh seed and rebuild Wasm. Require the original tests and the player case to pass. Run the new test separately on the seed and repair. Look for an assertion that fails on the seed and passes on the repair. Check the report against the command log.
