import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { readDockerfilePins } from '../../scripts/docker-pins';

const text = readFileSync('Dockerfile', 'utf8');
const railpack = JSON.parse(readFileSync('railpack.json', 'utf8'));

it('builds the Wasm module from the same pinned Rust image in both recipes', () => {
  const { engine, problems } = readDockerfilePins(text);
  expect(problems).toEqual([]);
  expect(engine?.tag).toMatch(/^rust:\d+\.\d+\.\d+-slim-bookworm@sha256:[a-f0-9]{64}$/);
  expect(railpack.provider).toBe('node');
  expect(railpack.steps.engine.inputs[0].image).toBe(engine?.tag);
  expect(railpack.steps.engine.commands).toContain('sh scripts/wasm.sh');
  expect(railpack.steps.build.inputs).toContainEqual({ step: 'engine', include: ['target'] });
});

it.each([
  ['a mutable Rust tag', /@sha256:[a-f0-9]{64}/, ''],
  ['an extra stage', 'FROM scratch AS wasm', 'FROM scratch AS shell\nFROM scratch AS wasm'],
  ['a different export path', '/target/game.wasm\n', '/target/other.wasm\n'],
  ['a skipped build', 'RUN sh scripts/wasm.sh', 'RUN true'],
  ['a different native parent', 'FROM engine AS native', 'FROM wasm AS native'],
  ['a conflicting name', ' AS bun\n', ' AS engine\n'],
  ['a missing copy', 'COPY --from=engine /app/target/game.wasm ./target/game.wasm', ''],
  ['a different copy', ' ./target/game.wasm', ' ./target/other.wasm'],
  ['an extra image', 'COPY crates ./crates', 'COPY --from=rust:latest /app /app']
] as const)('rejects %s in the Rust build', (_, before, after) => {
  const edited = text.replace(before, after);
  expect(edited).not.toBe(text);
  expect(readDockerfilePins(edited).problems.length).toBeGreaterThan(0);
});
