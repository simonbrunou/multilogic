import type { LayoutLoad } from './$types';

export const prerender = true;
export const ssr = false;

export const load: LayoutLoad = async ({ route }) => {
  const list = route.id === '/' || route.id === '/daily';
  return { available: list || (await import('#game')).available };
};
