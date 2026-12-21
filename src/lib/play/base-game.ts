import { call } from '#game';
import type { PuzzleType } from '../../engine/core/types';
import type { PlayableGame } from './playable';

type Action =
  | { kind: 'start' | 'undo' | 'redo' | 'hint' }
  | { kind: 'restore'; cells: number[]; notes: [number, number[]][] }
  | { kind: 'erase'; index: number }
  | { kind: 'note' | 'input'; index: number; value: number };

interface View {
  history: { cells: [number, number[]][] };
  fixed: boolean[];
  conflicts: number[];
  solved: boolean;
  progress: boolean;
  maxDigit: number;
  accepted: boolean;
  hint: number | null;
}

/** The grid consumes arrays and Sets. Rust owns the history and each transition. */
export abstract class UndoableGame<I> implements PlayableGame {
  cells: number[] = [];
  notes: Set<number>[] = [];
  private view: View;

  protected constructor(
    private readonly type: PuzzleType,
    readonly instance: I,
    readonly solution: number[]
  ) {
    this.view = this.apply({ kind: 'start' });
  }

  private apply(action: Action): View {
    const prior = action.kind === 'start' ? null : this.view.history;
    const board = { type: this.type, instance: this.instance };
    this.view = call('play', [board, this.solution, prior, action]);
    this.cells = this.view.history.cells.map(([value]) => value);
    this.notes = this.view.history.cells.map(([, marks]) => new Set(marks));
    return this.view;
  }

  isGiven(index: number): boolean { return this.view.fixed[index]; }
  conflicts(): Set<number> { return new Set(this.view.conflicts); }
  isSolved(): boolean { return this.view.solved; }
  hasProgress(): boolean { return this.view.progress; }
  get maxDigit(): number { return this.view.maxDigit; }
  hint(): number | null { return this.apply({ kind: 'hint' }).hint; }

  input(index: number, value: number): boolean {
    return this.apply({ kind: 'input', index, value }).accepted;
  }

  erase(index: number): boolean {
    return this.apply({ kind: 'erase', index }).accepted;
  }

  toggleNote(index: number, value: number): boolean {
    return this.apply({ kind: 'note', index, value }).accepted;
  }

  restore(cells: number[], notes: [number, number[]][]): void {
    this.apply({ kind: 'restore', cells, notes });
  }

  undo(): void { this.apply({ kind: 'undo' }); }
  redo(): void { this.apply({ kind: 'redo' }); }
}
