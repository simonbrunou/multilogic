/** The browser owns the clock. Ordinary ticks only refresh the display. */
export class Clock {
  elapsedMs = $state(0);
  hintsUsed = $state(0);
  onEdit?: () => void;
  onStart?: (startedAt: number) => void;
  onRewind?: (elapsedMs: number) => void;
  startedAt = 0;
  private timer: ReturnType<typeof setInterval> | null = null;

  // Shared edits can arrive faster than the display refreshes.
  elapsedNow(): number {
    if (this.timer === null) return this.elapsedMs;
    return Math.max(this.elapsedMs, Date.now() - this.startedAt);
  }

  advanceClock(ms: number): void {
    // After a rewind the saved time may equal the display but be ahead
    // of the running timer. Count forward from that value immediately.
    if (this.timer !== null && ms >= this.elapsedMs && ms > Date.now() - this.startedAt) {
      this.startTimer(ms, this.hintsUsed);
    }
  }

  resumeTimer(): void {
    if (this.timer === null) this.startTimer(Math.max(this.elapsedMs, Date.now() - this.startedAt), this.hintsUsed);
  }

  protected startTimer(elapsedMs = 0, hintsUsed = 0): void {
    this.stopTimer();
    this.elapsedMs = elapsedMs;
    this.hintsUsed = hintsUsed;
    this.startedAt = Date.now() - elapsedMs;
    this.onStart?.(this.startedAt);
    let reported = elapsedMs;
    this.timer = setInterval(() => {
      const current = Date.now() - this.startedAt;
      if (current >= this.elapsedMs) this.elapsedMs = current;
      else if (this.elapsedMs > reported) {
        // Another tab cannot infer this time from our start after a rewind.
        // Report it once while the wall clock catches up.
        reported = this.elapsedMs;
        this.onRewind?.(reported);
      }
    }, 250);
  }

  stopTimer(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }
}
