<script lang="ts">
  import { onMount } from 'svelte';
  import { browserStorage, type Stats } from '#lib/storage.js';
  import { formatTime } from '#lib/share.js';
  import { difficultyLabel, t } from '#lib/i18n/index.js';
  const diffs = ['easy', 'medium', 'hard', 'expert'];
  let rows = $state<{ d: string; s: Stats }[]>([]);
  onMount(() => {
    const storage = browserStorage();
    if (!storage) return;
    rows = diffs.map((d) => ({ d, s: storage.getStats('sudoku', d) }));
  });
</script>
<main>
  <header><a href="/">{t('nav.backPuzzles')}</a><h1>{t('stats.title')}</h1></header>
  <table>
    <thead><tr><th>{t('stats.difficulty')}</th><th>{t('stats.solved')}</th><th>{t('stats.bestTime')}</th></tr></thead>
    <tbody>{#each rows as r (r.d)}<tr><td>{difficultyLabel(r.d)}</td><td>{r.s.solved}</td><td>{r.s.bestMs === null ? '—' : formatTime(r.s.bestMs)}</td></tr>{/each}</tbody>
  </table>
</main>
<style>main { max-width: 480px; margin: 40px auto; padding: 0 16px; } header { display: flex; align-items: center; gap: 16px; } header a { color: var(--accent); } table { width: 100%; border-collapse: collapse; } th, td { border-bottom: 1px solid var(--border); padding: 8px; text-align: left; } th { color: var(--text-muted); font-weight: 600; }</style>
