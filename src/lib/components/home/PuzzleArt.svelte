<script lang="ts" module>
  import type { PuzzleType } from '../../../engine/core/types';

  interface Diagram {
    cells: string[];
    highlighted: number[];
    blocked?: number[];
    clues?: number[];
    fontSize?: number;
  }

  const diagrams: Record<PuzzleType, Diagram> = {
    sudoku: { cells: ['5', '', '3', '', '7', '', '8', '', '2'], highlighted: [1, 4, 7] },
    tectonic: { cells: ['', '3', '', '2', '4', '1', '', '', ''], highlighted: [0, 1, 3, 5, 8] },
    kakuro: {
      cells: ['', '10', '9', '7', '', '5', '12', '8', ''],
      highlighted: [4, 8],
      blocked: [0, 1, 2, 3, 6],
      clues: [1, 2, 3, 6]
    },
    grecolatin: { cells: ['A2', '', 'C3', '', 'C2', '', 'C1', '', 'B2'], highlighted: [0, 4, 8], fontSize: 16 },
    yakuso: { cells: ['1', '', '3', '', '2', '', '1', '2', '3'], highlighted: [0, 2, 4], blocked: [6, 7, 8] }
  };

  function drawingCells(diagram: Diagram) {
    return diagram.cells.map((value, index) => {
      const x = 30 + 31 * (index % 3);
      const y = 30 + 31 * Math.floor(index / 3);
      const blocked = diagram.blocked?.includes(index);
      const clue = diagram.clues?.includes(index);
      const down = index < 3;
      return {
        value, x, y, clue,
        background: blocked ? 'currentColor' : diagram.highlighted.includes(index) ? 'var(--tile)' : null,
        radius: !blocked && [0, 2, 6, 8].includes(index) ? 6 : 1,
        ink: blocked ? 'var(--gallery-art-cell)' : 'currentColor',
        textX: clue ? x + (down ? -6 : 6) : x,
        textY: clue ? y + (down ? 10 : -3) : y + 7,
        fontSize: clue ? 11 : diagram.fontSize ?? 21
      };
    });
  }
</script>

<script lang="ts">
  let { puzzle }: { puzzle: PuzzleType } = $props();
  const cells = $derived(drawingCells(diagrams[puzzle]));
</script>

<svg viewBox="0 0 124 124" aria-hidden="true" fill="none" stroke="currentColor"
  stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">
  <rect x="17" y="19" width="94" height="94" rx="8" fill="currentColor" />
  <rect x="14" y="14" width="94" height="94" rx="8" fill="var(--gallery-art-cell)" />
  {#each cells as cell, index (index)}
    {#if cell.background}
      <rect x={cell.x - 15} y={cell.y - 15} width="30" height="30" stroke="none"
        rx={cell.radius} fill={cell.background} />
    {/if}
    {#if cell.clue}
      <path d="M{cell.x - 15} {cell.y - 15}l30 30" stroke="var(--gallery-art-cell)" stroke-width="1.5" />
    {/if}
    {#if cell.value}
      <text x={cell.textX} y={cell.textY} font-size={cell.fontSize} fill={cell.ink}>{cell.value}</text>
    {/if}
  {/each}
  <path d="M45.5 15v92M76.5 15v92M15 45.5h92M15 76.5h92" stroke-width={puzzle === 'tectonic' ? 0.9 : 2} />
  {#if puzzle === 'tectonic'}
    <path d="M76.5 15v61H108M46 46h30M46 46v30H14" stroke-width="4" />
  {:else if puzzle === 'yakuso'}
    <path d="M46 79v27m31-27v27" stroke="var(--gallery-art-cell)" stroke-width="1.5" />
  {/if}
  <rect x="14" y="14" width="94" height="94" rx="8" />
</svg>

<style>
  svg {
    display: block;
    width: 100%;
    color: var(--gallery-art-ink);
  }
  text {
    stroke: none;
    text-anchor: middle;
    font-weight: 800;
  }
</style>
