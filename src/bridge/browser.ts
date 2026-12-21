import { bind } from './bind';

const url = new URL('../../target/game.wasm', import.meta.url);
const engine = await WebAssembly.instantiateStreaming(fetch(url)).then(
  ({ instance }) => bind(instance),
  () => null
);
export const available = engine !== null;
export function call<T>(op: string, args: unknown): T {
  if (!engine) throw new Error('Game module unavailable');
  return engine<T>(op, args);
}
