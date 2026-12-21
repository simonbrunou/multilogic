# Player contracts

Use the [glossary](../../GLOSSARY.md) and check the [decisions](../adr/) for the area you change. Call out any conflict with a decision before changing the contract.

## Replay

1. Run `bun run replay sudoku daily 2026-12-20` to reproduce an old share. For a raw seed run `bun run replay tectonic hard 'élève|🔎'`. Pass a type, a band and a string seed, or a type, `daily` and an ISO date.
2. Append zero-based numeric actions in order. Try `bun run replay sudoku daily 2026-12-20 input:0:8 note:1:1 erase:0 undo redo`. Inspect the cells, notes, conflicts and next hint in the JSON. For Greco-Latin use `bun run replay grecolatin daily 2026-12-20 digit:0:1 letter:0:A clear:0 undo hint`. Positions start at zero. Enter symbols as displayed. The output shows each half separately using the save format.
3. Compare with `tests/compat/replays.json`. The 25 rows come from TypeScript revision `93ba9d0`, one daily and one Unicode seed in each band per type. The fallback index is zero-based in the version 4 bundle. The command runs live generation only. For the worker and fallback use the [packaged tests](release.md).

For a native worker request run `echo '{"op":"generate","args":["sudoku","medium","sudoku|daily|2026-12-20"]}' | cargo run --locked --quiet --bin replay`. Compare the serialized instance, solution and achieved band. See [the Rust boundary](../adr/0002-rust-game.md) before changing request fields.

## Rules at the board

| Type | A finished board | During play |
| --- | --- | --- |
| Sudoku | Each row, column and 3 by 3 box contains 1 through 9. | Givens stay fixed. Digits that clash with peers can be highlighted. |
| Tectonic | A region of size N contains 1 through N. Equal digits cannot touch, even diagonally. | The region limits the value a player can place. |
| Kakuro | A horizontal or vertical run contains distinct digits 1 through 9 with the clue sum. | Black cells hold clues or walls. A completed run can fail its sum even when every digit differs. |
| Yakuso | Each digit owns one row and appears as many times as its value. Match the shown column totals. | A cross marks a zero. Completing a row locks its remaining blanks. Reopening it frees the automatic crosses. |
| Greco-Latin | Each row and column uses every digit and letter once. Each pair occurs once on the board. | A clue can fix just one half. Only complete pairs count toward the score. A full board still needs to be valid. |

Numeric hints select a cell when a hint exists. Greco-Latin hints can fill a dimension and can be undone. Numeric grids support notes, undo and redo. An edit after undo discards the redo history. Resuming a save starts with empty history.

On an unfinished numeric board, changing difficulty asks for confirmation if the player has entered a digit, a manual cross or a note. Automatic crosses from Yakuso clues do not count as player edits. Turning off error highlighting hides conflict colors on numeric grids. It does not change the solution.

## Across visits

- Free play uses `play:TYPE`. A daily uses `daily:TYPE:YYYY-MM-DD` in UTC. A matching `/daily/TYPE#TYPE:YYYY-MM-DD` link selects that date. Keep the requested difficulty separate from the achieved band.
- Keep the `ml:game:` prefix and version 3 envelope. Numeric saves hold cells, sparse notes and a serialized solution. Greco-Latin saves hold separate digit and letter arrays with `-1` for missing halves. Keep elapsed milliseconds, hint count, solved and recorded flags. See `tests/compat/saves.json` for examples from the same revision.
- A new daily adds an optional `session` string beside `version` and `data`. Reopening a pruned daily starts a separate game. Keep older saves readable without that field. Test an early start in another tab when storage is full and a later start after deletion. See [daily clocks](../adr/0002-rust-game.md).
- A clock change could give older saves a negative time. Read negative elapsed and total times as zero. Treat a negative best time as missing until the next win. Keep the existing win count and any valid times, including zero.
- Count a win once per board, even across a reload. After Undo on a counted game, keep the saved finish time through reload and replay. Statistics group free play by type and requested band. Dailies have a separate group per type. Test two tabs before changing persistence.
- Two tabs can follow edits to the same unfinished board. Loading another tab's progress keeps notes mode and a selection that remains playable. On an unrecorded game it keeps the longer elapsed time. It resets local undo history. A timer update alone keeps undo history. If a Yakuso cross replaces the focused button, move focus to the grid's tab stop.
- A tab starts with the saved time. When the browser can list Web Locks, a tab resuming an unrecorded game can pick up an earlier start on its first edit, even if that edit wins. The winning time in the banner and Share should match the saved result after reload. Test both orders in `tests/release/shared-clock.spec.ts`. If the save only becomes readable after play starts, check the winning move and a retry on departure in `tests/release/late-daily.spec.ts`.
- When Web Locks serialize competing moves, the first saved move takes precedence. A stale write must preserve a stored win or replacement board. See [save coordination limits](../adr/0002-rust-game.md).
- Keep French and English labels, light and dark themes and one keyboard tab stop per playable grid. Left and right move in reading order. Up and down scan a column. Follow [grid conventions](conventions.md) before changing cell markup.
