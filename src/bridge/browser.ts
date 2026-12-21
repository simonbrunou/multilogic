import { bind, checkGame } from './bind';

const url = new URL('../../target/game.wasm', import.meta.url);
async function instantiate(response: Response) {
  const { instance, module } = await WebAssembly.instantiateStreaming(response);
  checkGame(module);
  return bind(instance);
}

async function load() {
  const response = await fetch(url);
  if (!response.ok) return null;
  try {
    return await instantiate(response);
  } catch {
    // The browser may have cached corrupt bytes at an immutable URL.
    return instantiate(await fetch(url, { cache: 'reload' }));
  }
}

const engine = await load().catch(() => null);
export const available = engine !== null;
export function call<T>(op: string, args: unknown): T {
  if (!engine) throw new Error('Game module unavailable');
  return engine<T>(op, args);
}
