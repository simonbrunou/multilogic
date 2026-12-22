<script lang="ts">
  import type { PlayableGame } from '../play/playable';
  import { t } from '#lib/i18n/index.js';
  import { cellView } from '../play/cell-view';
  import { gridKeyboard } from '../play/grid-nav';
  let { game, selected, tick = 0, conflicts = new Set<number>(), highlightErrors = true, onselect }:
    { game: PlayableGame; selected: number | null; tick?: number; conflicts?: Set<number>; highlightErrors?: boolean; onselect: (i: number) => void } = $props();

  const cells = $derived(cellView(game, 9, tick));
  const tabStop = $derived(selected ?? 0);
</script>

<div
  class="grid"
  role="grid"
  aria-label={t('aria.grid', { label: t('puzzle.sudoku') })}
  {@attach gridKeyboard({ cols: 9, total: 81, focusable: () => true, selected, onselect })}
>
  {#each cells as cell, i (i)}
    <button
      class={['cell', {
        given: game.isGiven(i),
        selected: selected === i,
        conflict: highlightErrors && conflicts.has(i),
        'boxedge-r': i % 3 === 2,
        'boxedge-b': Math.floor(i / 9) % 3 === 2
      }]}
      aria-current={selected === i ? 'true' : undefined}
      aria-label={cell.label}
      data-cell={i}
      tabindex={i === tabStop ? 0 : -1}
      onclick={() => onselect(i)}
    >
      {#if cell.value !== 0}{cell.value}{:else if cell.notes}<span class="notes">{cell.notes}</span>{/if}
    </button>
  {/each}
</div>

<style>
  .grid { display: grid; grid-template-columns: repeat(9, minmax(0, 1fr)); aspect-ratio: 1; width: min(92vw, 480px); border: 2px solid var(--grid-line); gap: 1px; background: var(--grid-line); }
  .cell { min-width: 0; padding: 0; background: var(--surface); color: var(--text); border: none; font-size: clamp(16px, 5vw, 26px); display: flex; align-items: center; justify-content: center; cursor: pointer; aspect-ratio: 1; }
  .cell.given { font-weight: 700; color: var(--accent); }
  .cell.selected { background: var(--selected-bg); }
  .cell.conflict { background: var(--danger-bg); color: var(--danger); box-shadow: inset 0 0 0 2px var(--danger); text-decoration: underline wavy var(--danger); text-underline-offset: 2px; }
  .cell.boxedge-r { border-right: 2px solid var(--grid-line); margin-right: -1px; }
  .cell.boxedge-b { border-bottom: 2px solid var(--grid-line); margin-bottom: -1px; }
</style>
