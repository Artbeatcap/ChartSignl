export interface AutoAdvanceTimer {
  cancel: () => void;
}

/**
 * One scheduled advance at a time. A second tap still runs select(),
 * and it does not schedule another navigation.
 */
export function createAutoAdvance(options: {
  next: () => void;
  delayMs: number;
  schedule: (fn: () => void, ms: number) => AutoAdvanceTimer;
}) {
  let blocked = false;
  let timer: AutoAdvanceTimer | null = null;

  return {
    advance(select: () => void) {
      select();
      if (blocked) return;
      blocked = true;
      timer = options.schedule(() => {
        timer = null;
        options.next();
      }, options.delayMs);
    },
    cancel() {
      timer?.cancel();
      timer = null;
    },
    reset() {
      timer?.cancel();
      timer = null;
      blocked = false;
    },
  };
}
