import type { PlayableGame } from './play/playable';

export class GameStore {
  game = $state<PlayableGame | null>(null);
  selected = $state<number | null>(null);
  noteMode = $state(false);
  elapsedMs = $state(0);
  hintsUsed = $state(0);
  /** Incremented after each mutation to force derived re-reads. */
  tick = $state(0);
  private timer: ReturnType<typeof setInterval> | null = null;
  private startedAt = 0;

  load(game: PlayableGame, elapsedMs = 0, hintsUsed = 0): void {
    this.game = game;
    this.selected = null;
    this.noteMode = false;
    this.elapsedMs = elapsedMs;
    this.hintsUsed = hintsUsed;
    this.tick = 0;
    this.startTimer();
  }

  private startTimer(): void {
    this.stopTimer();
    this.startedAt = Date.now() - this.elapsedMs;
    this.timer = setInterval(() => { this.elapsedMs = Date.now() - this.startedAt; }, 250);
  }

  stopTimer(): void {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  }

  private bump(): void { this.tick += 1; }

  enter(value: number): void {
    if (!this.game || this.selected === null) return;
    if (this.noteMode) this.game.toggleNote(this.selected, value);
    else this.game.input(this.selected, value);
    if (this.game.isSolved()) this.stopTimer();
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
    if (cellIndex !== null) { this.selected = cellIndex; this.hintsUsed += 1; }
  }
}
