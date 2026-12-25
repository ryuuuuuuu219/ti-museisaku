import { createIdleInput, type InputSnapshot } from './input';

/** Approved by the user on 2026-12-25; no game balance values are defined here. */
export const SIMULATION_HZ = 60;
export const FIXED_STEP_SECONDS = 1 / SIMULATION_HZ;

export interface SimulationClock {
  readonly tick: number;
  readonly timeSeconds: number;
}

export interface SimulationState {
  readonly clock: SimulationClock;
  /** Recorded intent only: no aiming, shooting, or element mechanic is executed. */
  readonly lastInput: InputSnapshot;
}

export type StepFunction = (
  state: SimulationState,
  input: InputSnapshot,
) => SimulationState;

export function createInitialState(): SimulationState {
  return Object.freeze({ clock: Object.freeze({ tick: 0, timeSeconds: 0 }), lastInput: createIdleInput() });
}

export const step: StepFunction = (state, input) => {
  const tick = state.clock.tick + 1;
  if (!Number.isSafeInteger(tick)) throw new RangeError('tick exceeds safe integer range');
  const lastInput = Object.freeze({
    aim: input.aim === null ? null : Object.freeze({ ...input.aim }),
    firing: input.firing,
    switchElement: input.switchElement,
  });
  return Object.freeze({
    clock: Object.freeze({ tick, timeSeconds: tick * FIXED_STEP_SECONDS }), lastInput,
  });
};
