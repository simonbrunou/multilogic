import { Clock } from './play/clock.svelte';
import type { PlayableGame } from './play/playable';

export class GameStore extends Clock {
  game = $state<PlayableGame | null>(null);
  selected = $state<number | null>(null);
  noteMode = $state(false);
  /** Incremented after each mutation to force derived re-reads. */
  tick = $state(0);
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
    if (this.noteMode) this.game.toggleNote(this.selected, value);
    else this.game.input(this.selected, value);
    this.bump();
  }

  erase(): void {
    if (!this.game || this.selected === null) return;
    this.game.erase(this.selected);
    this.bump();
  }

  undo(): void { this.game?.undo(); this.bump(); }
  redo(): void { this.game?.redo(); this.bump(); }

  hint(): void {
    if (!this.game) return;
    const cellIndex = this.game.hint();
    if (cellIndex !== null) { this.selected = cellIndex; this.hintsUsed += 1; this.onEdit?.(); }
  }
}
