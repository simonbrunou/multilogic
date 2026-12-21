import { afterNavigate } from '$app/navigation';
import { browser } from '$app/env';
import { onMount } from 'svelte';

// Back and Forward can change only the fragment, without a route navigation.
export function dailyHash() {
  let hash = $state(browser ? location.hash : '');
  const sync = () => { hash = location.hash; };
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
