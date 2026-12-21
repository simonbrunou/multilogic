import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { DIFFICULTIES, PUZZLE_TYPES, type Difficulty, type PuzzleType } from '../../src/engine/core/types.ts';
import type { ResultResponse } from '../../src/worker/protocol';

interface Input {
  type: PuzzleType;
  difficulty: Difficulty;
  date?: string;
  seed: string;
}

export interface Row extends Input {
  instance: string;
  solution: string;
  achieved: Difficulty;
}

const dates = [
  '2020-01-01', '2024-02-29', '2026-03-29', '2026-10-25', '2026-12-20',
  '2026-12-21', '2026-12-31', '2027-01-01', '2028-02-29', '2038-01-19'
];

function inputs(): Input[] {
  const cases: Input[] = [];
  for (const type of PUZZLE_TYPES) {
    for (const date of dates) {
      cases.push({ type, date, seed: type + '|daily|' + date, difficulty: 'medium' });
    }
    for (const difficulty of DIFFICULTIES) {
      const seeds = [
        '', 'élève|🔎', '42', '0', 'z'.repeat(65), '東京', '\0seed',
        type + '|' + difficulty + '|free|172800', 'café', 'cafe\u0301', 'seed-099', 'seed-100'
      ];
      for (const seed of seeds) cases.push({ type, difficulty, seed });
    }
  }
  return cases;
}

// Check native output against the original TypeScript boards before using it
// as the per-request reference for each package's worker.
export function seedMatrix(): Row[] {
  const cases = inputs();
  const lines = cases.map(({ type, difficulty, seed }) =>
    JSON.stringify({ op: 'generate', args: [type, difficulty, seed] })
  );
  const results = execFileSync('cargo', ['run', '--locked', '--quiet', '--release', '--bin', 'replay'], {
    input: lines.join('\n') + '\n', encoding: 'utf8'
  }).trimEnd().split('\n');
  assert.equal(results.length, cases.length);
  const rows = cases.map((input, i) => {
    const { instance, solution, achievedDifficulty }: Omit<ResultResponse, 'id' | 'kind'> = JSON.parse(results[i]);
    return { ...input, instance, solution, achieved: achievedDifficulty };
  });
  const ordered = rows.map(r => [r.type, r.difficulty, r.seed, r.instance, r.solution, r.achieved]);
  const digest = createHash('sha256').update(JSON.stringify(ordered)).digest('hex');
  assert.equal(digest, '4853461790cef8ddd676bb5036bf342d12300111fb076923875360b65eed07d7',
    'Native generation differs from TypeScript 93ba9d0');
  return rows;
}
