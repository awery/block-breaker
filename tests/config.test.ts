import { describe, expect, it } from 'vitest';
import { config, configRanges } from '../src/config';

function valueAt(path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], config);
}

describe('config', () => {
  it('starts every value inside its debug-panel slider range', () => {
    for (const [path, range] of Object.entries(configRanges)) {
      const value = valueAt(path);
      expect(typeof value, path).toBe('number');
      expect(value as number, path).toBeGreaterThanOrEqual(range[0]);
      expect(value as number, path).toBeLessThanOrEqual(range[1]);
    }
  });
});
