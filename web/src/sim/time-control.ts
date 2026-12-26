import { timeMultiplier } from './formulas';

/**
 * Unified time control (phase09 / K17, S02 + U08).
 *
 * One game clock: the simulation advances in fixed 60Hz ticks of game time.
 * Every duration in the sim (missile 0.8s flight, weapon CD, vortex /
 * blackhole / unify remaining time, the 18s wave, summon and teleport
 * intervals) is counted in those ticks, so a single real-time rate drives
 * all of them. The platform converts real elapsed time to ticks with
 * effectiveTimeScale(); the tick sequence itself never depends on the rate,
 * so replays (config + command ticks) reproduce regardless of the time
 * mode used while playing.
 *
 * Modes (S02): pause / normal (等速) / fast (強化倍速). The fast rate is
 * the QoL upgrade multiplier 1 + a*b*10^(-5), max 10. The unify-accelerate
 * superweapon multiplier multiplies on top in every non-pause mode (N09:
 * one shared frame per kind, replacement instead of stacking).
 *
 * Provisional readings (phase09, reported for confirmation):
 * - Pause stops tick advancement only. Battle commands issued while paused
 *   are queued and applied on the first tick after resuming; withdraw
 *   resumes first so a run can always be ended. Time-mode buttons always
 *   work. Which clock each subsystem uses and input during pause were
 *   undecided in the memo (S02 残件).
 * - No cap on the combined fast x unify multiplier (final cap undecided).
 * - The mode resets to normal when a run starts, ends, or returns to
 *   preparation, so no multiplier or temporary effect carries over.
 */
export type TimeMode = 'pause' | 'normal' | 'fast';

export const TIME_MODES: readonly TimeMode[] = ['pause', 'normal', 'fast'];

/** QoL fast-forward multiplier from upgrade levels a/b (S02, max 10). */
export function qolTimeMultiplier(a: number, b: number): number {
  return timeMultiplier(a, b);
}

/**
 * Real-time rate: game seconds advanced per real second.
 * Pause is 0; normal is the unify acceleration alone; fast multiplies the
 * QoL multiplier by the unify acceleration.
 */
export function effectiveTimeScale(
  mode: TimeMode,
  qolMultiplier: number,
  unifyAcceleration: number,
): number {
  if (mode === 'pause') return 0;
  if (mode === 'fast') return qolMultiplier * unifyAcceleration;
  return unifyAcceleration;
}
