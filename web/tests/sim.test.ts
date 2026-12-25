import { describe, expect, it } from 'vitest';
import { createSeededRandom } from '../src/sim/random';
import { createInitialState, FIXED_STEP_SECONDS, step } from '../src/sim/step';
import { createIdleInput, type InputSnapshot } from '../src/sim/input';

describe('deterministic simulation shell', () => {
  it('repeats the same sequence, including seed zero', () => {
    for (const seed of [0, 1, 42, 0xffff_ffff]) {
      const a = createSeededRandom(seed); const b = createSeededRandom(seed);
      const values = Array.from({ length: 256 }, () => a());
      expect(values).toEqual(Array.from({ length: 256 }, () => b()));
      expect(values.every((value) => value >= 0 && value < 1)).toBe(true);
      expect(new Set(values).size).toBeGreaterThan(1);
    }
  });
  it('has a stable known seed vector and distinguishes seeds', () => {
    const rng = createSeededRandom(1);
    expect(Array.from({ length: 3 }, () => rng() * 0x1_0000_0000)).toEqual([270369, 67634689, 2647435461]);
    expect(createSeededRandom(1)()).not.toBe(createSeededRandom(2)());
    expect(() => createSeededRandom(-1)).toThrow(RangeError);
  });
  it('replays inputs with identical results without mutating caller data', () => {
    const initial = createInitialState();
    const input: InputSnapshot = Object.freeze({ aim: Object.freeze({ x: 0.2, y: 0.7 }), firing: true, switchElement: 'fire' });
    const inputs = [input, createIdleInput(), input];
    const replay = () => inputs.reduce(step, initial);
    expect(replay()).toEqual(replay());
    expect(initial.clock).toEqual({ tick: 0, timeSeconds: 0 });
    expect(replay().lastInput).toEqual(input);
    expect(replay().lastInput).not.toBe(input);
    expect(replay().clock).toEqual({ tick: 3, timeSeconds: 3 * FIXED_STEP_SECONDS });
  });
  it('advances exactly one second after 60 fixed steps', () => {
    let state = createInitialState();
    for (let i = 0; i < 60; i++) state = step(state, createIdleInput());
    expect(state.clock).toEqual({ tick: 60, timeSeconds: 1 });
    expect(Object.isFrozen(state.clock)).toBe(true);
  });
});
