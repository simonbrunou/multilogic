# Conventions

## Grid cell accessibility

Each grid component (`SudokuGrid`, `KakuroGrid`, `TectonicGrid`, `YakusoGrid`, `GrecoBoard`) renders a `role="grid"` container. Every selectable cell is a `<button>`, and the selected cell carries `aria-current="true"`. Most cells that can never be selected are `<div role="gridcell">`: Yakuso givens, auto-zeros and totals, and every Kakuro black cell. Greco is the exception: its fully-given cells stay `<button>`s with `tabindex="-1"`, `GrecoStore.select()` ignores them, and `greco-board.test.ts` counts them among the n×n cell buttons.

Keep selectable cells as buttons:

- `aria-selected` is invalid on a button.
- `role="gridcell"` would replace the button role that `tests/components/sudoku-grid.test.ts` and `greco-board.test.ts` query with `getByRole('button')`. `e2e/smoke.spec.ts` also selects Yakuso input cells as `button.cell.input`.
- A `<div>` cell loses native Enter/Space activation, and `grid-nav.ts` handles arrow keys only.

No grid has `role="row"` wrappers today: cells sit directly under `role="grid"`. A move to `role="gridcell"` + `aria-selected` has to add them and rewrite those tests.

## Safari / WebKit

CI runs the Chromium component and end-to-end suites. For a WebKit check use a host or container with the matching Playwright browser and system libraries. With the app [built for release](release.md), run `bun run test:release --browser=webkit`. Report the actual engine and viewport. WebKit on Linux leaves Safari on a device untested.

For new grids follow `YakusoGrid.svelte`. Use `repeat(n, minmax(0, 1fr))` columns, `min-width: 0` and zero cell padding. Test a narrow viewport with the longest content, including pencil marks. Keep button dimensions stable and check the accessible name in each language.
