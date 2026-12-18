<script lang="ts">
  import { PUZZLE_TYPES } from '../../engine/core/types';
  import { dailyProgress } from '#lib/daily-progress.svelte.js';
  import { t, puzzleTypeLabel } from '#lib/i18n/index.js';

  const progress = dailyProgress();
</script>

<svelte:head>
  <title>{t('daily.title')} — Multilogic</title>
</svelte:head>

<main>
  <header>
    <a href="/">{t('nav.backPuzzles')}</a>
    <h1>{t('daily.title')}</h1>
  </header>
  <ul>
    {#each PUZZLE_TYPES as key (key)}
      <li>
        <a href="/daily/{key}">
          <span>{t('daily.heading', { label: puzzleTypeLabel(key), date: progress.date })}</span>
          {#if progress.solved.includes(key)}<span class="done" aria-label={t('play.solved')}>✓</span>{/if}
        </a>
      </li>
    {/each}
  </ul>
</main>

<style>
  main {
    max-width: 480px;
    margin: 40px auto;
    padding: 0 16px;
  }
  header {
    display: flex;
    align-items: center;
    gap: 16px;
    margin-bottom: 16px;
  }
  h1 {
    margin: 0;
    font-size: 1.4rem;
  }
  a {
    color: var(--accent);
  }
  ul {
    list-style: none;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  li a {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 14px;
    border: 1px solid var(--border);
    border-radius: 8px;
    text-decoration: none;
    font-weight: 600;
    background: var(--surface-2);
    color: var(--text);
  }
  li a:hover {
    background: var(--surface-3);
  }
  .done {
    flex: none;
    color: var(--success, var(--accent));
    font-weight: 800;
  }
</style>
