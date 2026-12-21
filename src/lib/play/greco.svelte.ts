import { Clock } from './clock.svelte';
import { grecoStep, type GrecoAction, type GrecoView } from './greco-game';
import { deserializeInstance, toValidation, validateGrid, type ValidationResult } from '../../engine/puzzles/grecolatin/rules';
import type { GrecoLatinInstance } from '../../engine/puzzles/grecolatin/types';
import type { Board, SavedGreco, Snapshot } from '../storage';

export class GrecoStore extends Clock {
  private board = $state.raw<GrecoLatinInstance>({ n: 5, digitClues: [], letterClues: [] });
  private view = $state.raw<GrecoView | null>(null);
  selected = $state<number | null>(null);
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

  private apply(action: GrecoAction): void {
    const view = grecoStep(this.board, this.view, action);
    this.view = view;
    if (action.kind === 'start' || action.kind === 'restore') return;
    if (action.kind === 'hint' && view.hint === null) return;
    if (view.hint !== null) {
      this.selected = view.hint;
      this.hintsUsed += 1;
    }
    if (view.result.complete && view.result.valid) this.stopTimer();
    this.onEdit?.();
  }

  load(n: number, digitClues: (number | null)[], letterClues: (number | null)[]): void {
    this.board = { n, digitClues: [...digitClues], letterClues: [...letterClues] };
    this.apply({ kind: 'start' });
    this.selected = null;
    this.startTimer();
  }

  loadBoard(board: Board) {
    const { n, digitClues, letterClues } = deserializeInstance(board.instance);
    this.load(n, digitClues, letterClues);
  }

  restore(save: Snapshot) {
    if (!('digits' in save)) throw new Error('Expected a Greco-Latin board');
    this.restoreState(save.digits, save.letters, save.elapsedMs, save.hintsUsed);
  }

  snapshot({ instance }: Board, difficulty: string): SavedGreco {
    const { valid, complete } = this.result;
    return {
      type: 'grecolatin', difficulty, instance, digits: this.digits, letters: this.letters,
      solved: valid && complete, elapsedMs: this.elapsedMs, hintsUsed: this.hintsUsed, recorded: false
    };
  }

  restoreState(digits: number[], letters: number[], elapsedMs: number, hintsUsed = this.hintsUsed): void {
    this.apply({ kind: 'restore', digits, letters });
    this.startTimer(elapsedMs, hintsUsed);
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

  hint(): void { this.apply({ kind: 'hint' }); }
}
