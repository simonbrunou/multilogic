<script lang="ts">
  import type { GameStore } from '../game.svelte';
  import type { PlayUiEntry } from '../play/registry';
  import NumberPad from './NumberPad.svelte';
  import Toolbar from './Toolbar.svelte';

  let { store, entry, highlightErrors, allowZero, paused = false }: {
    store: GameStore;
    entry: PlayUiEntry;
    highlightErrors: boolean;
    allowZero: boolean;
    paused?: boolean;
  } = $props();

  const conflicts = $derived.by(() => {
    void store.tick;
    return store.game?.conflicts() ?? new Set<number>();
  });
  const maxDigit = $derived(store.game?.maxDigit ?? 9);

  function onkey(e: KeyboardEvent) {
    if (paused || !store.game) return;
    const d = Number(e.key);
    if (d >= 1 && d <= maxDigit) store.enter(d);
    else if (e.key === '0' && allowZero) store.enter(0);
    else if (e.key === 'Backspace' || e.key === 'Delete') store.erase();
  }
</script>

<svelte:window onkeydown={onkey} />

{#if store.game}
  <entry.Grid
    game={store.game}
    selected={store.selected}
    tick={store.tick}
    {conflicts}
    {highlightErrors}
    onselect={(i: number) => (store.selected = i)}
  />
  <NumberPad onenter={(n) => store.enter(n)} noteMode={store.noteMode} {maxDigit} {allowZero} />
  <Toolbar
    noteMode={store.noteMode}
    onnote={() => (store.noteMode = !store.noteMode)}
    onundo={() => store.undo()}
    onredo={() => store.redo()}
    onerase={() => store.erase()}
    onhint={() => store.hint()}
  />
{/if}
