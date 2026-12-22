import { Clock } from './play/clock.svelte';
import type { PlayableGame } from './play/playable';
import { PLAY_UI } from './play/registry';
import type { Board, SavedGame, Snapshot } from './storage';

export class GameStore extends Clock {
  game = $state<PlayableGame | null>(null);
  selected = $state<number | null>(null);
  noteMode = $state(false);
  /** Incremented after each mutation to force derived re-reads. */
  tick = $state(0);

  loadBoard({ type, instance, solution }: Board) {
    this.load(PLAY_UI[type]!.makeGame(instance, solution));
  }

  restore(save: Snapshot) {
    if (!this.game || !('cells' in save)) throw new Error('Expected a numeric board');
    this.game.restore(save.cells, save.notes);
    this.tick++;
    this.startTimer(save.elapsedMs, save.hintsUsed);
  }

  snapshot({ type, instance, solution }: Board, difficulty: string): SavedGame {
    const game = this.game!;
    const notes: SavedGame['notes'] = [];
    game.notes.forEach((digits, i) => { if (digits.size) notes.push([i, [...digits]]); });
    return {
      type, difficulty, instance, solution, cells: game.cells, notes, solved: game.isSolved(),
      elapsedMs: this.elapsedMs, hintsUsed: this.hintsUsed, recorded: false
    };
  }

  load(game: PlayableGame, elapsedMs = 0, hintsUsed = 0): void {
    this.game = game;
    this.selected = null;
    this.noteMode = false;
    this.tick = 0;
    this.startTimer(elapsedMs, hintsUsed);
  }

  private bump(): void {
    this.tick += 1;
    if (this.game?.isSolved()) this.stopTimer();
    this.onEdit?.();
  }

  enter(value: number): void {
    if (!this.game || this.selected === null) return;
    const accepted = this.noteMode
      ? this.game.toggleNote(this.selected, value)
      : this.game.input(this.selected, value);
    if (accepted) this.bump();
  }

  erase(): void {
    if (!this.game || this.selected === null) return;
    if (this.game.erase(this.selected)) this.bump();
  }

  undo(): void { this.game?.undo(); this.bump(); }
  redo(): void { this.game?.redo(); this.bump(); }

  hint(): void {
    if (!this.game) return;
    const cellIndex = this.game.hint();
    if (cellIndex !== null) { this.selected = cellIndex; this.hintsUsed += 1; this.onEdit?.(); }
  }
}
