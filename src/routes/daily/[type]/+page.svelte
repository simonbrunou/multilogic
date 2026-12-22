<script lang="ts">
  import { playSession } from '#lib/play/session.svelte.js';
  import { dailyHash } from '#lib/daily-hash.svelte.js';
  import { page } from '$app/state';
  import { GameStore } from '#lib/game.svelte.js';
  import NumberBoard from '#lib/components/NumberBoard.svelte';
  import TimerView from '#lib/components/TimerView.svelte';
  import SolvedBanner from '#lib/components/SolvedBanner.svelte';
  import type { PuzzleType } from '../../../engine/core/types';
  import { PLAY_UI } from '#lib/play/registry.js';
  import { t, puzzleTypeLabel } from '#lib/i18n/index.js';

  const puzzleType = $derived(page.params.type as PuzzleType);
  const entry = $derived(Object.hasOwn(PLAY_UI, puzzleType) ? PLAY_UI[puzzleType] : undefined);
  const store = new GameStore();
  const hash = dailyHash();
  const session = playSession(store, () => entry ? { type: puzzleType, hash: hash() } : null);
  const date = $derived(session.date);
  const { share } = session;
</script>

<svelte:head>
  <title>{entry ? `${t('daily.heading', { label: puzzleTypeLabel(puzzleType), date })} — Multilogic` : 'Multilogic'}</title>
</svelte:head>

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
      {#if session.solved}
        <SolvedBanner timeMs={store.elapsedMs} hints={store.hintsUsed} onshare={share} />
      {/if}
      <NumberBoard
        {store}
        {entry}
        allowZero={puzzleType === 'yakuso'}
        highlightErrors={session.highlightErrors}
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
