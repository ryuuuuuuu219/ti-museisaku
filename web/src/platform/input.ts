import { createIdleInput, type InputSnapshot } from '../sim/input';

export interface InputSource { read(): InputSnapshot }

/** Keyboard/pointer bindings are intentionally not introduced by the scaffold. */
export function createIdleInputSource(): InputSource {
  const idle = createIdleInput();
  return { read: () => idle };
}
