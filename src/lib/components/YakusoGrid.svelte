<script lang="ts">
  import { tick as afterRender } from 'svelte';
  import { MARKED_ZERO, AUTO_ZERO, type YakusoGame } from '../play/yakuso-game';
  import { t } from '#lib/i18n/index.js';
  import { cellView } from '../play/cell-view';
  import { gridKeyboard } from '../play/grid-nav';

  let {
    game,
    selected = null,
    tick = 0,
    conflicts = new Set<number>(),
    highlightErrors = true,
    onselect
  }: {
    game: YakusoGame;
    selected: number | null;
    tick?: number;
    conflicts?: Set<number>;
    highlightErrors?: boolean;
    onselect: (i: number) => void;
  } = $props();

  const cells = $derived(cellView(game, game.instance.cols, tick));
  const cols = $derived(game.instance.cols);
  const rows = $derived(game.instance.rows);
  // Auto-filled zeros are read-only (locked), so they neither take input nor join keyboard nav.
  const isInput = (i: number) =>
    i < cells.length && !game.isGiven(i) && cells[i].value !== AUTO_ZERO;
  const firstInput = $derived(cells.findIndex((_, i) => isInput(i)));
  const tabStop = $derived(selected !== null && isInput(selected) ? selected : firstInput);

  let grid: HTMLElement;
  $effect.pre(() => {
    // Another tab can turn the focused button into a read-only zero.
    const next = cells;
    const active = document.activeElement;
    if (!(active instanceof HTMLButtonElement) || !grid?.contains(active)) return;
    if (next[Number(active.dataset.cell)]?.value !== AUTO_ZERO) return;
    void afterRender().then(() => {
      if (!grid?.isConnected || active.isConnected || document.activeElement !== document.body) return;
      const stop = grid.querySelector<HTMLButtonElement>('button[tabindex="0"]');
      if (stop) {
        onselect(Number(stop.dataset.cell));
        stop.focus();
      }
    });
  });
  // One total per column; `null` is hidden — the player must deduce that column's sum.
  const totalCells = $derived(
    game.instance.totals.map((total) => ({
      text: total === null ? '' : String(total),
      hidden: total === null,
      aria: total === null ? t('aria.hiddenTotal') : t('aria.total', { total })
    }))
  );
</script>

<div
  class="grid"
  role="grid"
  aria-label={t('aria.grid', { label: t('puzzle.yakuso') })}
  style="grid-template-columns: repeat({cols}, minmax(0, 1fr)); width: min(92vw, {cols * 56}px);"
  {@attach gridKeyboard({ cols, total: cells.length, focusable: isInput, selected, onselect })}
  bind:this={grid}
>
  {#each cells as cell, i (i)}
    {#if game.isGiven(i)}
      <div class="cell given" role="gridcell">{cell.value}</div>
    {:else if cell.value === AUTO_ZERO}
      <div class="cell input auto-zero" role="gridcell" aria-label={cell.label}>
        <span class="zero">0</span>
      </div>
    {:else}
      <button
        class={['cell input', { selected: selected === i, conflict: highlightErrors && conflicts.has(i) }]}
        aria-current={selected === i ? 'true' : undefined}
        aria-label={cell.label}
        data-cell={i}
        tabindex={i === tabStop ? 0 : -1}
        onclick={() => onselect(i)}
      >
        {#if cell.value === MARKED_ZERO}<span class="zero">0</span>{:else if cell.value !== 0}{cell.value}{:else if cell.notes}<span class="notes">{cell.notes}</span>{/if}
      </button>
    {/if}
  {/each}
  {#each totalCells as cell, c (c)}
    <div
      class={['cell total', { 'hidden-total': cell.hidden, firsttotal: c === 0 }]}
      role="gridcell"
      aria-label={cell.aria}
    >{cell.text}</div>
  {/each}
</div>

<p class="legend">{t('yakuso.legend', { rows })}</p>

<style>
  .grid {
    display: grid;
    gap: 2px;
    background: var(--surface-3);
    padding: 2px;
    border-radius: 6px;
  }
  .cell {
    font-size: clamp(16px, 5vw, 26px);
    display: flex;
    align-items: center;
    justify-content: center;
    aspect-ratio: 1;
    min-width: 0;
    padding: 0;
    box-sizing: border-box;
    border: none;
    border-radius: 3px;
  }
  .cell.given { background: var(--given-bg); color: var(--text); font-weight: 700; }
  .cell.input { background: var(--surface); color: var(--accent); cursor: pointer; }
  .cell.input.selected { background: var(--selected-bg); }
  .cell.input.conflict { background: var(--danger-bg); color: var(--danger); box-shadow: inset 0 0 0 2px var(--danger); }
  .cell.input .zero { color: var(--text-muted); font-weight: 700; }
  .cell.input.auto-zero { cursor: default; }
  .cell.total {
    background: var(--cell-block);
    color: var(--cell-block-text);
    font-weight: 700;
    margin-top: 4px;
  }
  /* A hidden total: the player must deduce this column's sum. */
  .cell.total.hidden-total { background: var(--surface-3); color: var(--text-muted); }
  .cell.total.hidden-total::before { content: '?'; opacity: 0.5; }
  .legend { font-size: 12px; color: var(--text-muted); margin: 4px 0 0; }
</style>
