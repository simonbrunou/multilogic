<script lang="ts">
  import { playSession } from '#lib/play/session.svelte.js';
  import { page } from '$app/state';
  import { GameStore } from '#lib/game.svelte.js';
  import NumberPad from '#lib/components/NumberPad.svelte';
  import Toolbar from '#lib/components/Toolbar.svelte';
  import TimerView from '#lib/components/TimerView.svelte';
  import SolvedBanner from '#lib/components/SolvedBanner.svelte';
  import type { PuzzleType } from '../../../engine/core/types';
  import { PLAY_UI } from '#lib/play/registry.js';
  import { t, puzzleTypeLabel } from '#lib/i18n/index.js';

  const puzzleType = $derived(page.params.type as PuzzleType);
  const entry = $derived(Object.hasOwn(PLAY_UI, puzzleType) ? PLAY_UI[puzzleType] : undefined);
  const store = new GameStore();
  const session = playSession(store, () => entry ? { type: puzzleType, hash: page.url.hash } : null);
  const date = $derived(session.date);
  const { share } = session;

  const conflicts = $derived.by(() => {
    void store.tick;
    return store.game?.conflicts() ?? new Set<number>();
  });
  const solved = $derived(session.solved);
  const maxDigit = $derived(store.game?.maxDigit ?? 9);

  const allowZero = $derived(puzzleType === 'yakuso');

  function onkey(e: KeyboardEvent) {
    if (session.loading || session.error || !entry) return;
    const d = Number(e.key);
    if (d >= 1 && d <= maxDigit) store.enter(d);
    else if (e.key === '0' && allowZero) store.enter(0);
    else if (e.key === 'Backspace' || e.key === 'Delete') store.erase();
  }
</script>

<svelte:head>
  <title>{entry ? `${t('daily.heading', { label: puzzleTypeLabel(puzzleType), date })} — Multilogic` : 'Multilogic'}</title>
</svelte:head>

<svelte:window onkeydown={onkey} />

<main>
  {#if !entry}
    <p>{t('daily.notADaily')}</p>
    <a href="/daily">{t('nav.backDaily')}</a>
  {:else}
    <header>
      <a href="/daily">{t('nav.backDaily')}</a>
      <TimerView ms={store.elapsedMs} />
      <h1 class="page-title">{t('daily.heading', { label: puzzleTypeLabel(puzzleType), date })}</h1>
    </header>

    <details class="howto">
      <summary>{t('play.howToPlay')}</summary>
      <p>{t(`rules.${puzzleType}`)}</p>
    </details>

    {#if session.loading}
      <p>{t('play.generating')}</p>
    {:else if session.error}
      <p role="alert">{t('play.genFailed')}</p>
      <button class="btn" onclick={() => session.newGame(session.difficulty)}>{t('play.retry')}</button>
    {:else if store.game}
      {#if solved}
        <SolvedBanner timeMs={store.elapsedMs} hints={store.hintsUsed} onshare={share} />
      {/if}
      <entry.Grid
        game={store.game}
        selected={store.selected}
        tick={store.tick}
        {conflicts}
        highlightErrors={session.highlightErrors}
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
  {/if}
</main>

<style>
  main { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 12px; }
  header { display: flex; gap: 16px; align-items: center; width: min(92vw, 480px); justify-content: space-between; }
  header a { color: var(--accent); text-decoration: none; }
  .page-title { margin: 0; font-size: 1rem; font-weight: 400; }
  .howto { width: min(92vw, 480px); font-size: 0.85rem; color: var(--text-muted); }
  .howto summary { cursor: pointer; padding: 4px 0; min-height: 44px; display: flex; align-items: center; color: var(--accent); }
  .howto p { margin: 4px 0 0; line-height: 1.5; }
</style>
