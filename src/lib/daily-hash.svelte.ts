import { afterNavigate } from '$app/navigation';
import { browser } from '$app/env';
import { page } from '$app/state';
import { onMount } from 'svelte';

// Back and Forward can change only the fragment, without a route navigation.
export function dailyHash() {
  let hash = $state(browser ? location.hash : '');
  function sync() {
    // History can leave this board before SvelteKit unmounts it. The daily
    // list's empty hash must not open today and prune the board we just left.
    if (location.pathname === page.url.pathname) hash = location.hash;
  }
  afterNavigate(sync);
  onMount(() => {
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    return () => {
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('popstate', sync);
    };
  });
  return () => hash;
}
