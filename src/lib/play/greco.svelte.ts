import { call } from '#game';
import { toValidation, validateGrid, type ValidationResult, type WireValidation } from '../../engine/puzzles/grecolatin/rules';
import type { GrecoLatinInstance } from '../../engine/puzzles/grecolatin/types';

type Action =
  | { kind: 'start' | 'undo' | 'hint' }
  | { kind: 'restore'; digits: number[]; letters: number[] }
  | { kind: 'clear'; index: number }
  | { kind: 'digit' | 'letter'; index: number; value: number };

interface View {
  history: { cells: [number | null, number | null][] };
  cells: number[];
  result: WireValidation;
  canUndo: boolean;
  hint: number | null;
}

export class GrecoStore {
  private board = $state.raw<GrecoLatinInstance>({ n: 5, digitClues: [], letterClues: [] });
  private view = $state.raw<View | null>(null);
  selected = $state<number | null>(null);
  elapsedMs = $state(0);
  hintsUsed = $state(0);
  private timer: ReturnType<typeof setInterval> | null = null;
  private startedAt = 0;

  get n(): number { return this.board.n; }
  get digitClues(): (number | null)[] { return this.board.digitClues; }
  get letterClues(): (number | null)[] { return this.board.letterClues; }
  get canUndo(): boolean { return this.view?.canUndo ?? false; }
  get cells(): number[] { return this.view?.cells ?? []; }

  // Version 3 saves and the board use -1 for each missing symbol.
  digits = $derived(this.view?.history.cells.map(([digit]) => digit ?? -1) ?? []);
  letters = $derived(this.view?.history.cells.map(([, letter]) => letter ?? -1) ?? []);

  get result(): ValidationResult {
    const result = this.view?.result;
    return result ? toValidation(result) : validateGrid(this.n, []);
  }

  private apply(action: Action): void {
    const prior = action.kind === 'start' ? null : this.view?.history;
    this.view = call<View>('grecoPlay', [this.board, prior, action]);
  }

  load(n: number, digitClues: (number | null)[], letterClues: (number | null)[]): void {
    this.board = { n, digitClues: [...digitClues], letterClues: [...letterClues] };
    this.apply({ kind: 'start' });
    this.selected = null;
    this.elapsedMs = 0;
    this.hintsUsed = 0;
    this.startTimer();
  }

  restoreState(digits: number[], letters: number[], elapsedMs: number): void {
    this.apply({ kind: 'restore', digits, letters });
    this.elapsedMs = elapsedMs;
    this.startTimer();
  }

  isDigitGiven(i: number): boolean { return this.digitClues[i] != null; }
  isLetterGiven(i: number): boolean { return this.letterClues[i] != null; }
  isFullyGiven(i: number): boolean { return this.isDigitGiven(i) && this.isLetterGiven(i); }
  select(i: number): void { if (!this.isFullyGiven(i)) this.selected = i; }

  setDigit(value: number): void {
    if (this.selected !== null) this.apply({ kind: 'digit', index: this.selected, value });
  }

  setLetter(value: number): void {
    if (this.selected !== null) this.apply({ kind: 'letter', index: this.selected, value });
  }

  clear(): void {
    if (this.selected !== null) this.apply({ kind: 'clear', index: this.selected });
  }

  undo(): void { this.apply({ kind: 'undo' }); }

  hint(): void {
    this.apply({ kind: 'hint' });
    const index = this.view?.hint;
    if (index != null) {
      this.selected = index;
      this.hintsUsed += 1;
    }
  }

  private startTimer(): void {
    this.stopTimer();
    this.startedAt = Date.now() - this.elapsedMs;
    this.timer = setInterval(() => { this.elapsedMs = Date.now() - this.startedAt; }, 250);
  }

  stopTimer(): void {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  }
}
