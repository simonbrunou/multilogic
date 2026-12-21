/** The browser owns the clock. A move triggers a save, a clock tick does not. */
export class Clock {
  elapsedMs = $state(0);
  hintsUsed = $state(0);
  onEdit?: () => void;
  private timer: ReturnType<typeof setInterval> | null = null;

  protected startTimer(elapsedMs = 0, hintsUsed = 0): void {
    this.stopTimer();
    this.elapsedMs = elapsedMs;
    this.hintsUsed = hintsUsed;
    const start = Date.now() - elapsedMs;
    this.timer = setInterval(() => {
      this.elapsedMs = Math.max(0, Date.now() - start);
    }, 250);
  }

  stopTimer(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }
}
