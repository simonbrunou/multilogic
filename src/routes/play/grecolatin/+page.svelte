<script lang="ts">
  import { playSession } from '#lib/play/session.svelte.js';
  import { GrecoStore } from '#lib/play/greco.svelte.js';
  import GrecoBoard from '#lib/components/GrecoBoard.svelte';
  import TimerView from '#lib/components/TimerView.svelte';
  import SolvedBanner from '#lib/components/SolvedBanner.svelte';
  import type { Difficulty } from '../../../engine/core/types';
  import { difficultyLabel, t, puzzleTypeLabel } from '#lib/i18n/index.js';

  const store = new GrecoStore();
  const session = playSession(store, () => ({ type: 'grecolatin' }));
  const difficulty = $derived(session.difficulty);
  const { newGame } = session;
</script>

<main>
  <header>
    <a href="/">{t('nav.backPuzzles')}</a>
    <TimerView ms={store.elapsedMs} />
    <span>{puzzleTypeLabel('grecolatin')} · {difficultyLabel(difficulty)}</span>
  </header>

  {#if session.loading}
    <p>{t('play.generating')}</p>
  {:else if session.error}
    <p class="error">{t('play.genFailed')}</p>
    <button class="btn" onclick={() => newGame(difficulty)}>{t('play.retry')}</button>
  {:else}
    {#if session.solved}
      <SolvedBanner
        timeMs={store.elapsedMs}
        hints={store.hintsUsed}
        onnewgame={() => newGame(difficulty)}
      />
    {/if}
    <GrecoBoard {store} />
  {/if}

  <div class="diffs">
    {#each ['easy', 'medium', 'hard', 'expert'] as d (d)}
      <button
        class={['btn', { 'is-active': difficulty === d }]}
        onclick={() => newGame(d as Difficulty)}
      >{difficultyLabel(d)}</button>
    {/each}
  </div>
</main>

<style>
  main {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    padding: 12px;
  }

  header {
    display: flex;
    gap: 16px;
    align-items: center;
    width: min(92vw, 480px);
    justify-content: space-between;
  }

  header a {
    color: var(--accent);
    text-decoration: none;
  }

  .diffs {
    display: flex;
    gap: 6px;
    margin-top: 10px;
    flex-wrap: wrap;
    justify-content: center;
  }

  .error {
    color: var(--danger);
  }
</style>
