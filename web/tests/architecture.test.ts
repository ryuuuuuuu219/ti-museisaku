import { expect, it } from 'vitest';
import { resolve } from 'node:path';
import { checkArchitecture, inspectSource } from '../scripts/check-architecture.mjs';

it('accepts the source tree', () => { expect(checkArchitecture()).toEqual([]); });
it.each([
  "import type { X } from '../render/x'", "export * from '../ui/x'",
  "import('../platform/x')", "require('../platform/x')", "import(target)",
  "type T = import('../ui/x').X", 'Math.random()', "Math['random']()",
  'const { random } = Math', 'Date.now()', 'globalThis.Math.random()',
])('rejects a forbidden sim dependency or ambient source: %s', (source) => {
  const root = resolve('src');
  expect(inspectSource(resolve(root, 'sim/probe.ts'), source, root).length).toBeGreaterThan(0);
});
it('rejects sibling outer-layer and direct main-to-sim imports', () => {
  const root = resolve('src');
  expect(inspectSource(resolve(root, 'render/probe.ts'), "import '../platform/input'", root).length).toBeGreaterThan(0);
  expect(inspectSource(resolve(root, 'main.ts'), "import './sim/step'", root).length).toBeGreaterThan(0);
});
