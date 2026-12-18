<script lang="ts">
  import { goto } from '$app/navigation';
  import { dailyProgress, puzzles } from '#lib/daily-progress.svelte.js';
  import { locale, puzzleTypeLabel, t } from '#lib/i18n/index.js';
  import LanguageSwitcher from '#lib/components/LanguageSwitcher.svelte';
  import Icon from '#lib/components/Icon.svelte';
  import PuzzleArt from '#lib/components/home/PuzzleArt.svelte';
  import calendar from '#lib/components/home/calendar.svg';

  const progress = dailyProgress();
  const today = $derived(new Date(progress.date).toLocaleDateString(locale(), {
    dateStyle: 'full',
    timeZone: 'UTC'
  }));

  function surprise() {
    const puzzle = puzzles[Math.floor(Math.random() * puzzles.length)];
    void goto(`/play/${puzzle}`);
  }
</script>

<div class="home">
  <header>
    <div class="wrap">
      <a class="wordmark" href="/">
        <svg viewBox="0 0 40 40" width="36" height="36" aria-hidden="true" fill="currentColor">
          <rect x="1" y="2" width="17" height="17" rx="5" />
          <circle cx="30" cy="10" r="9" />
          <path d="M9.5 21 19 38H0Z" stroke="currentColor" stroke-linejoin="round" stroke-width="2" />
          <rect x="22" y="22" width="16" height="16" rx="4" />
        </svg>
        Multilogic
      </a>
      <nav class="links" aria-label={t('home.more')}>
        <a href="/" aria-current="page"><Icon name="grid" size={17} />{t('home.puzzles')}</a>
        <a href="/daily"><Icon name="calendar" size={19} />{t('home.dailyLink')}</a>
        <a href="/stats"><Icon name="stats" size={18} />{t('home.stats')}</a>
      </nav>
      <div class="tools">
        <LanguageSwitcher compact />
        <a href="/settings" aria-label={t('home.settings')} title={t('home.settings')}>
          <Icon name="settings" size={22} />
        </a>
      </div>
    </div>
  </header>

  <main class="wrap">
    <section class="banner" aria-labelledby="daily">
      <time datetime={progress.date}><Icon name="calendar" size={19} /><span>{today}</span></time>
      <h1 id="daily">{t('home.daily')}</h1>
      <p>{t('home.dailyIntro')}</p>
      <div class="launch">
        <a class="start" href="/daily">{t('home.dailyAction')}<Icon name="arrow" /></a>
        <div class="progress">
          <div class="dots" aria-hidden="true">
            {#each puzzles as puzzle (puzzle)}
              <span class={{ done: progress.solved.includes(puzzle) }}></span>
            {/each}
          </div>
          {t('home.progress', { count: progress.solved.length, total: puzzles.length })}
        </div>
      </div>
      <img src={calendar} alt="" />
    </section>

    <div class="section-title">
      <h2>{t('home.freePlay')}</h2>
      <button onclick={surprise}><Icon name="shuffle" size={19} />{t('home.surprise')}</button>
    </div>
    <nav class="games" aria-label={t('home.playHeading')}>
      {#each puzzles as puzzle (puzzle)}
        <a href="/play/{puzzle}" data-puzzle={puzzle} title={t(`rules.${puzzle}`)}>
          <div class="drawing"><PuzzleArt {puzzle} /></div>
          <div class="caption"><strong>{puzzleTypeLabel(puzzle)}</strong><Icon name="arrow" size={21} /></div>
          <span>{t(`home.summary.${puzzle}`)}</span>
        </a>
      {/each}
    </nav>
  </main>
</div>

<style>
  @font-face {
    font-family: 'DM Sans';
    src: url('/fonts/dm-sans-latin.woff2') format('woff2');
    font-weight: 100 900;
    font-display: swap;
  }

  :global(body:has(.home)) { margin: 0; }
  .home {
    --ink: #201e2e;
    --paper: #fdfcf9;
    --purple: #6740d9;
    --line: #e7e5e2;
    --panel: #e7dfff;
    --secondary: #494260;
    --action: #6841df;
    --ring: #6740d9;
    color: var(--ink);
    background: var(--paper);
    min-height: 100svh;
    padding-bottom: 48px;
    font: 500 1rem/1.45 'DM Sans', system-ui, sans-serif;
    letter-spacing: -0.015em;
  }
  :global([data-theme='dark']) .home {
    --ink: var(--text);
    --paper: var(--bg);
    --purple: #c4b1ff;
    --line: var(--border);
    --panel: #332b4b;
    --secondary: #e2dbf4;
    --ring: #c4b1ff;
  }
  .home, .home * { box-sizing: border-box; }
  h1, h2, p { margin: 0; }
  h1, h2 { line-height: 1.08; letter-spacing: -0.045em; }
  a { color: inherit; text-decoration: none; }
  .wrap { width: min(1120px, 88%); margin-inline: auto; }
  header { border-bottom: 1px solid var(--line); }
  header .wrap, .links, .tools, header a, .launch, .start, .section-title,
  button, .caption, .progress, .dots, time {
    display: flex;
    align-items: center;
  }
  header .wrap { min-height: 84px; justify-content: space-between; gap: 20px; }
  .wordmark { font-weight: 880; font-size: 1.8125rem; letter-spacing: -0.059em; gap: 10px; }
  .wordmark svg { color: var(--purple); }
  .links { gap: clamp(20px, 3vw, 44px); margin-right: 5%; align-self: stretch; }
  .links a { position: relative; gap: 8px; font-weight: 650; min-height: 44px; height: 100%; }
  .links a[aria-current]::after {
    content: '';
    position: absolute;
    bottom: -1px;
    width: 100%;
    height: 3px;
    background: currentColor;
    border-radius: 2px;
  }
  .links a:is([aria-current], :hover), .tools a:hover { color: var(--purple); }
  .tools { gap: 16px; }
  .tools a { min-height: 44px; min-width: 44px; justify-content: space-between; }
  .tools a::before { content: ''; height: 23px; width: 1px; background: var(--line); }

  .banner {
    position: relative;
    isolation: isolate;
    overflow: hidden;
    margin-top: clamp(28px, 3vw, 46px);
    padding: clamp(36px, 3.65vw, 54px) 5%;
    border-radius: 28px;
    background: var(--panel);
  }
  .banner::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -2;
    background-image: linear-gradient(90deg, #9472eb28 1px, transparent 1px),
                      linear-gradient(#9472eb28 1px, transparent 1px);
    background-size: 36px 36px;
    mask-image: linear-gradient(90deg, transparent 27%, black 84%);
  }
  time { font-weight: 700; gap: 9px; color: var(--purple); }
  time span::first-letter { text-transform: uppercase; }
  h1 {
    font-size: clamp(2.5rem, 4.55vw, 3.9375rem);
    margin: 14px 0 10px;
    font-weight: 830;
    letter-spacing: -0.057em;
  }
  .banner p { max-width: 55%; font-size: clamp(1rem, 1.54vw, 1.25rem); color: var(--secondary); }
  .banner img {
    position: absolute;
    width: 44%;
    height: 97%;
    right: 2.4%;
    bottom: 1%;
    z-index: -1;
    object-fit: contain;
  }
  .launch { gap: 26px; margin-top: 30px; }
  .start {
    gap: 16px;
    background: var(--action);
    color: #fff;
    font-size: 1.0625rem;
    font-weight: 720;
    border-radius: 14px;
    min-height: 54px;
    padding: 0 25px;
    justify-content: center;
  }
  .start:hover { background: #552bbf; }
  .progress { gap: 11px; color: var(--secondary); font-size: 0.875rem; font-weight: 650; }
  .dots { gap: 5px; }
  .dots span { width: 12px; height: 12px; border-radius: 50%; border: 1.7px solid #a48bdd; }
  .dots .done { background: var(--purple); border-color: var(--purple); }

  .section-title { margin: 36px 0 18px; justify-content: space-between; }
  h2 { font-size: 2.0625rem; font-weight: 810; }
  button {
    border: 0;
    background: none;
    cursor: pointer;
    gap: 9px;
    color: var(--purple);
    padding: 0 1px;
    min-height: 44px;
    font: inherit;
    font-weight: 700;
  }
  button:hover { text-decoration: underline; }
  .games {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: clamp(12px, 1.35vw, 20px);
  }
  [data-puzzle=sudoku] { --wash: #dfd6ff; --tile: #b097ff; --angle: -9deg; }
  [data-puzzle=tectonic] { --wash: #c9efde; --tile: #75d7b2; --angle: 8deg; }
  [data-puzzle=kakuro] { --wash: #ffddbc; --tile: #ffad68; --angle: -7deg; }
  [data-puzzle=grecolatin] { --wash: #cce5ff; --tile: #87c6ff; --angle: 7deg; }
  [data-puzzle=yakuso] { --wash: #ffd5df; --tile: #ff94b1; --angle: -8deg; }
  .games a {
    background: var(--wash);
    color: #211f32;
    border-radius: 21px;
    padding: clamp(14px, 1.55vw, 22px);
  }
  :global([data-theme='dark']) .games a {
    background: color-mix(in srgb, var(--tile) 23%, var(--paper));
    color: var(--text);
  }
  .drawing {
    width: 74%;
    max-width: 133px;
    margin: 0 auto 15px;
    transform: rotate(var(--angle));
    transition: transform 0.18s ease-out;
  }
  @media (prefers-reduced-motion: no-preference) {
    .games a:is(:hover, :focus-visible) .drawing { transform: translateY(-4px) rotate(0) scale(1.05); }
  }
  .caption { justify-content: space-between; gap: 2px; }
  .caption strong { font-size: clamp(1.1875rem, 1.74vw, 1.5rem); font-weight: 820; letter-spacing: -0.045em; }
  .games a > span { display: block; font-size: 0.875rem; margin-top: 1px; }

  @media (min-width: 881px) and (max-height: 825px) {
    header .wrap { min-height: 70px; }
    .banner { margin-top: 28px; padding-block: 34px; }
    .section-title { margin: 24px 0 14px; }
    .drawing { max-width: 115px; margin-bottom: 10px; }
  }
  @media (max-width: 1060px) {
    .wrap { width: 92%; }
    .links { margin-right: 0; }
    .games a { padding: 14px; }
    .games a > span { font-size: 0.8125rem; }
  }
  @media (max-width: 880px) {
    .games { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    header .wrap { flex-wrap: wrap; gap: 0; padding-top: 10px; }
    .links { order: 3; width: 100%; justify-content: center; margin-top: 6px; }
    .links a { min-height: 48px; }
    .banner { padding-inline: 4%; }
    .banner img { right: 0; }
    .progress { align-items: start; flex-direction: column; gap: 4px; }
  }
  @media (max-width: 700px) {
    .wrap { width: calc(100% - 32px); }
    .wordmark { font-size: 1.5rem; gap: 7px; }
    .wordmark svg { width: 30px; }
    .tools { gap: 10px; }
    .links { justify-content: space-between; gap: 4px; }
    .links a { font-size: 0.875rem; gap: 6px; }
    .banner { margin-top: 20px; padding: 24px 20px; border-radius: 22px; }
    time { font-size: 0.8125rem; }
    h1 { font-size: clamp(1.8125rem, 7.3vw, 2.5rem); margin: 12px 0 8px; }
    .banner p { max-width: 53%; font-size: 0.9375rem; }
    .banner img { width: 51%; height: 66%; bottom: 4%; right: -2%; }
    .launch { flex-direction: column; gap: 14px; align-items: start; margin-top: 17px; }
    .start { min-height: 46px; font-size: 0.9375rem; padding-inline: 16px; gap: 10px; }
    .progress { flex-direction: row; align-items: center; font-size: 0.75rem; gap: 7px; }
    .dots { gap: 3px; }
    .dots span { width: 9px; height: 9px; }
    .section-title { margin: 20px 0 10px; }
    h2 { font-size: 1.625rem; }
    button { font-size: 0.875rem; }
    .games { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .games a { border-radius: 17px; }
    .games a:last-child {
      grid-column: span 2;
      display: grid;
      align-content: center;
      grid-template-columns: 31% 1fr;
      column-gap: 6%;
      align-items: center;
    }
    .games a:last-child .drawing { grid-row: span 2; width: 100%; max-width: 90px; margin: auto; }
    .games a:last-child .caption { align-self: end; }
    .games a:last-child > span { align-self: start; }
    .drawing { margin-bottom: 8px; max-width: 105px; }
  }
  @media (max-width: 380px) {
    .links :global(svg) { display: none; }
    .games a { padding: 11px; }
    .caption :global(svg) { width: 16px; }
    .caption strong { font-size: 1.0625rem; }
    .banner { padding-inline: 14px; }
    .banner img { width: 46%; bottom: 1%; }
    .start { padding-inline: 12px; }
  }
</style>
