import { readFileSync } from 'node:fs';
import { bind } from './bind';

const bytes = readFileSync('target/game.wasm');
export const call = bind(new WebAssembly.Instance(new WebAssembly.Module(bytes)));
export const available = true;
