<script lang="ts">
  import { locale, setLocale, localeNames, t, type Locale } from '#lib/i18n/index.js';
  import Icon from './Icon.svelte';

  let { compact = false }: { compact?: boolean } = $props();
  const locales = Object.keys(localeNames) as Locale[];
</script>

<label class={['lang', { compact }]}>
  <span class={{ 'sr-only': compact }}>{t('settings.language')}</span>
  {#if compact}
    <span class="code" aria-hidden="true">
      <Icon name="globe" size={19} />{locale().toUpperCase()}<Icon name="down" size={15} />
    </span>
  {/if}
  <select value={locale()} onchange={(e) => setLocale(e.currentTarget.value as Locale)}>
    {#each locales as l (l)}
      <option value={l}>{localeNames[l]}</option>
    {/each}
  </select>
</label>

<style>
  .lang {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  select {
    min-height: 44px;
    padding: 4px 8px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--surface-2);
    color: var(--text);
    cursor: pointer;
    font: inherit;
  }
  .compact {
    position: relative;
    min-height: 44px;
  }
  .code {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 14px;
    font-weight: 750;
  }
  .compact select {
    position: absolute;
    inset: 0;
    width: 100%;
    opacity: 0;
  }
  .compact:focus-within {
    outline: 2px solid var(--ring);
    outline-offset: 3px;
  }
  @media (max-width: 380px) {
    .code :global(svg:first-child) { display: none; }
  }
</style>
