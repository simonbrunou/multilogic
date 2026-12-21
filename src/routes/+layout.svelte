<script lang="ts">
	import { browser } from '$app/env';
	import { available } from '#game';
	import { initLocale, t } from '#lib/i18n/index.js';
	import { initTheme } from '#lib/theme.svelte.js';
	import UpdatePrompt from '#lib/components/UpdatePrompt.svelte';
	import '#lib/styles/app.css';

	let { children } = $props();

	// Resolve locale and theme during init (before first paint) rather than in onMount, so
	// visitors don't see a flash of the wrong language/palette. ssr=false, so this is
	// client-only. (The inline script in app.html also pre-applies the theme for safety.)
	if (browser) {
		initLocale();
		initTheme();
	}
</script>

<svelte:head>
	<title>Multilogic</title>
</svelte:head>

{#snippet retry(action: () => void)}
	<main class="app-error" role="alert">
		<p>{t('error.title')}</p>
		<button onclick={action}>{t('error.reload')}</button>
	</main>
{/snippet}

{#if available}
	<svelte:boundary onerror={(error) => console.error('[multilogic] render error', error)}>
		{@render children()}
		{#snippet failed(_error, reset)}
			{@render retry(reset)}
		{/snippet}
	</svelte:boundary>
{:else}
	{@render retry(() => location.reload())}
{/if}

<UpdatePrompt />

<style>
	.app-error {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 12px;
		padding: 32px 12px;
	}
	.app-error button {
		min-height: 44px;
		padding: 6px 14px;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--surface-2);
		color: var(--text);
		cursor: pointer;
	}
</style>
