<script lang="ts">
  import { playSession } from '#lib/play/session.svelte.js';
  import { dailyHash } from '#lib/daily-hash.svelte.js';
  import { GrecoStore } from '#lib/play/greco.svelte.js';
  import GrecoBoard from '#lib/components/GrecoBoard.svelte';
  import TimerView from '#lib/components/TimerView.svelte';
  import SolvedBanner from '#lib/components/SolvedBanner.svelte';
  import { t, puzzleTypeLabel } from '#lib/i18n/index.js';

  const store = new GrecoStore();
  const hash = dailyHash();
  const session = playSession(store, () => ({ type: 'grecolatin', hash: hash() }));
  const date = $derived(session.date);
  const { share } = session;
</script>

<svelte:head>
  <title>{t('daily.heading', { label: puzzleTypeLabel('grecolatin'), date })} — Multilogic</title>
</svelte:head>

<main>
  <header>
    <a href="/daily">{t('nav.backDaily')}</a>
    <TimerView ms={store.elapsedMs} />
    <h1 class="page-title">{t('daily.heading', { label: puzzleTypeLabel('grecolatin'), date })}</h1>
  </header>

  {#if session.loading}
    <p>{t('play.generating')}</p>
  {:else if session.error}
    <p class="error" role="alert">{t('play.genFailed')}</p>
  {:else}
    {#if session.solved}
      <SolvedBanner timeMs={store.elapsedMs} hints={store.hintsUsed} onshare={share} />
    {/if}
    <GrecoBoard {store} />
  {/if}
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
  .page-title {
    margin: 0;
    font-size: 1rem;
    font-weight: 400;
  }
  .error {
    color: var(--danger);
  }
</style>
