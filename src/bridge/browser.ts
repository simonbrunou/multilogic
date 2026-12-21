import { bind } from './bind';

const url = new URL('../../target/game.wasm', import.meta.url);
const { instance } = await WebAssembly.instantiateStreaming(fetch(url));
export const call = bind(instance);
