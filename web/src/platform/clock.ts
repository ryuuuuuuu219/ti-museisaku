import { createInitialState, FIXED_STEP_SECONDS, step, type SimulationState } from '../sim/step';
import type { InputSource } from './input';

/** Wall-clock scheduling belongs outside sim. Hidden-tab time is paused, not caught up. */
export function startClock(input: InputSource, onFrame: (state: SimulationState) => void): () => void {
  let state = createInitialState();
  let previous: number | null = null;
  let accumulated = 0;
  let frameId = 0;
  let stopped = false;
  onFrame(state);

  const resetClock = (): void => { previous = null; accumulated = 0; };
  const frame = (now: number): void => {
    if (stopped) return;
    if (document.hidden) resetClock();
    else {
      if (previous !== null) accumulated += (now - previous) / 1000;
      previous = now;
      while (accumulated >= FIXED_STEP_SECONDS) {
        state = step(state, input.read());
        accumulated -= FIXED_STEP_SECONDS;
      }
      onFrame(state);
    }
    frameId = requestAnimationFrame(frame);
  };
  document.addEventListener('visibilitychange', resetClock);
  frameId = requestAnimationFrame(frame);
  return () => {
    stopped = true;
    cancelAnimationFrame(frameId);
    document.removeEventListener('visibilitychange', resetClock);
  };
}
