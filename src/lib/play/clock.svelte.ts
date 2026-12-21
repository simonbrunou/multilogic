/** The browser owns the clock. A move triggers a save, a clock tick does not. */
export class Clock {
  elapsedMs = $state(0);
  hintsUsed = $state(0);
  onEdit?: () => void;
  private timer: ReturnType<typeof setInterval> | null = null;
  private startedAt = 0;

  // Shared edits can arrive faster than the display refreshes.
  elapsedNow(): number {
    if (this.timer === null) return this.elapsedMs;
    return Math.max(this.elapsedMs, Date.now() - this.startedAt);
  }

  advanceClock(ms: number): void {
    if (this.timer !== null && ms > this.elapsedNow()) this.startTimer(ms, this.hintsUsed);
  }

  protected startTimer(elapsedMs = 0, hintsUsed = 0): void {
    this.stopTimer();
    this.elapsedMs = elapsedMs;
    this.hintsUsed = hintsUsed;
    this.startedAt = Date.now() - elapsedMs;
    this.timer = setInterval(() => {
      this.elapsedMs = this.elapsedNow();
    }, 250);
  }

  stopTimer(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }
}
