import { createPrng } from '../src/engine/core/prng';
import { isDifficulty, PUZZLE_TYPES, type PuzzleType } from '../src/engine/core/types';
import { getModule } from '../src/engine/puzzles/registry';
import { grecoStep, type GrecoAction } from '../src/lib/play/greco-game';
import type { GrecoLatinInstance } from '../src/engine/puzzles/grecolatin/types';
import { dailySeed, dailySlot } from '../src/lib/daily';
import { encodeShare } from '../src/lib/share';
import { SudokuGame } from '../src/lib/game-core';
import { TectonicGame } from '../src/lib/play/tectonic-game';
import { YakusoGame } from '../src/lib/play/yakuso-game';
import { KakuroGame } from '../src/lib/play/kakuro-game';
import type { PlayableGame } from '../src/lib/play/playable';

function play(game: PlayableGame, actions: string[]) {
  for (const action of actions) {
    if (action === 'undo' || action === 'redo') {
      game[action]();
      continue;
    }
    const match = /^(?:(input|note):(\d+):(\d)|erase:(\d+))$/.exec(action);
    if (!match) throw new Error('Invalid action ' + action);
    const i = Number(match[2] ?? match[4]);
    if (i >= game.cells.length) throw new Error('Index outside board ' + action);
    if (match[1] === 'input') game.input(i, Number(match[3]));
    else if (match[1] === 'note') game.toggleNote(i, Number(match[3]));
    else game.erase(i);
  }
  return {
    cells: game.cells,
    notes: game.notes.flatMap((set, i) => set.size ? [[i, [...set]]] : []),
    conflicts: [...game.conflicts()].sort((a, b) => a - b),
    solved: game.isSolved()
  };
}

function symbolAction(text: string, n: number): GrecoAction {
  if (text === 'undo' || text === 'hint') return { kind: text };
  const m = /^(?:digit:(\d+):([1-9])|letter:(\d+):([A-I])|clear:(\d+))$/.exec(text);
  if (!m) throw new Error('Invalid action ' + text);
  const index = Number(m[1] ?? m[3] ?? m[5]);
  if (index >= n * n) throw new Error('Index outside board ' + text);
  if (m[5]) return { kind: 'clear', index };
  const value = m[2] ? Number(m[2]) - 1 : m[4].charCodeAt(0) - 65;
  if (value >= n) throw new Error('Invalid action ' + text);
  return { kind: m[2] ? 'digit' : 'letter', index, value };
}

function playSymbols(instance: GrecoLatinInstance, actions: string[]) {
  let view = grecoStep(instance, null, { kind: 'start' });
  for (const action of actions) {
    view = grecoStep(instance, view, symbolAction(action, instance.n));
  }
  const digitClues = view.history.cells.map(([a]) => a);
  const letterClues = view.history.cells.map(([, b]) => b);
  const placed = { n: instance.n, digitClues, letterClues };
  const { cells, result: validation } = view;
  return {
    cells, validation, digits: digitClues.map(d => d ?? -1), letters: letterClues.map(l => l ?? -1),
    hint: getModule('grecolatin').getHint?.(placed, { cells }) ?? null
  };
}

/** Run the live engine. A generation failure must reach the caller. */
export async function replay(type: PuzzleType, band: string, key: string, actions: string[] = []) {
  const date = band === 'daily' ? key : undefined;
  const difficulty = date === undefined ? band : 'medium';
  if (!isDifficulty(difficulty)) throw new Error('Unknown difficulty ' + difficulty);
  if (date !== undefined && !/^\d{4}-\d\d-\d\d$/.test(date)) throw new Error('Expected YYYY-MM-DD');
  const seed = date === undefined ? key : dailySeed(type, date);
  const mod = getModule(type);
  const result = await mod.generate({ difficulty, prng: createPrng(seed), signal: new AbortController().signal });
  const { instance, solution, achievedDifficulty: achieved } = result;
  const board = {
    type, difficulty, seed, achieved, instance: mod.serializeInstance(instance),
    ...(date === undefined ? {} : { date, hash: encodeShare({ type, date }), slot: dailySlot(type, date) })
  };
  if (mod.kind === 'construction') {
    return { ...board, solution: '', ...playSymbols(instance, actions) };
  }
  const solved = mod.solveComplete(instance, 2);
  const text = mod.serializeSolution(solution);
  if (solved.count !== 1 || mod.serializeSolution(solved.solution) !== text) {
    throw new Error('Solver disagrees with generated solution');
  }
  const game = {
    sudoku: () => new SudokuGame(instance.givens, solution),
    tectonic: () => new TectonicGame(instance, solution),
    kakuro: () => new KakuroGame(instance, solution),
    yakuso: () => new YakusoGame(instance, solution)
  }[mod.type as Exclude<PuzzleType, 'grecolatin'>]();
  const state = play(game, actions);
  return {
    ...board, solution: text, count: solved.count, rating: mod.rate(instance),
    hint: mod.getHint?.(instance, state) ?? null, ...state
  };
}

if (import.meta.main) {
  const [, , name, band, key, ...actions] = process.argv;
  const type = PUZZLE_TYPES.find((t) => t === name);
  if (!type || key === undefined) throw new Error('Usage: bun run replay TYPE BAND SEED [actions...]');
  console.log(JSON.stringify(await replay(type, band, key, actions), null, 2));
}
