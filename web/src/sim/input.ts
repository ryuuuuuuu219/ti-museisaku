export type Element = 'water' | 'fire' | 'lightning';

/** Intent only. Coordinate projection and control bindings are not gameplay defaults. */
export interface InputSnapshot {
  readonly aim: Readonly<{ x: number; y: number }> | null;
  readonly firing: boolean;
  readonly switchElement: Element | null;
}

export function createIdleInput(): InputSnapshot {
  return Object.freeze({ aim: null, firing: false, switchElement: null });
}
