import { describe, expect, test } from 'vitest';
import coral from '../fixtures/ocean-coral.json' with { type: 'json' };
import ocean from '../fixtures/ocean.json' with { type: 'json' };
import sunset from '../fixtures/sunset.json' with { type: 'json' };
import { ThemeEngine } from '../../src/index.js';
import { contract, createEngine, MemoryLogger } from '../helpers/contract.js';
import { merged, srgb, sunsetTheme } from '../helpers/themes.js';

const lowContrast = (): Record<string, unknown> => merged(sunsetTheme(), { color: { text: { $value: srgb(0.8, 0.8, 0.8) } } });

describe('validate (dry run)', () => {
  test('returns the full result and a previewable theme without storing anything', async () => {
    const engine = createEngine();
    const result = await engine.validate('sunset', sunset);
    expect(result.ok).toBe(true);
    expect(engine.has('sunset')).toBe(false);
    expect(engine.names()).toEqual([]);
    if (result.ok) {
      expect(result.theme.toCss()).toContain('[data-theme="sunset"]');
      expect(result.theme.resolve()['brand.logo']).toBe('sun');
    }
  });

  test('reports the same errors and warnings as load', async () => {
    const engine = createEngine();
    const broken = merged(sunsetTheme(), { color: { primary: { $value: 'nope' } } });
    expect((await engine.validate('x', broken)).errors).toEqual((await engine.load('x', broken)).errors);
    expect((await engine.validate('y', lowContrast())).warnings).toHaveLength(1);
  });

  test('does not replace an existing theme or rebuild its dependents', async () => {
    const engine = createEngine();
    await engine.load('ocean', ocean);
    await engine.load('coral', coral, { extends: 'ocean' });
    const before = engine.getTheme('coral');
    const result = await engine.validate('ocean', merged(sunsetTheme(), {}));
    expect(result.ok && result.dependents).toEqual([]);
    expect(engine.getTheme('ocean').resolve()['brand.logo']).toBe('wave');
    expect(engine.getTheme('coral')).toBe(before);
  });

  test('can check a child against a loaded base', async () => {
    const engine = createEngine();
    await engine.load('ocean', ocean);
    expect((await engine.validate('coral', coral, { extends: 'ocean' })).ok).toBe(true);
    expect(engine.has('coral')).toBe(false);
  });
});

describe('protected themes', () => {
  test('a protected theme cannot be replaced or unloaded', async () => {
    const engine = createEngine({ defaultTheme: 'ocean' });
    expect((await engine.load('ocean', ocean, { protected: true })).ok).toBe(true);
    expect(engine.isProtected('ocean')).toBe(true);
    const replace = await engine.load('ocean', sunset);
    expect(replace.ok).toBe(false);
    expect(replace.errors[0]?.code).toBe('protected-theme');
    expect(engine.unload('ocean')).toBe(false);
    expect(engine.getToken('ocean', 'brand.logo')).toBe('wave');
  });

  test('other themes can still extend and preview it', async () => {
    const engine = createEngine();
    await engine.load('ocean', ocean, { protected: true });
    expect((await engine.load('coral', coral, { extends: 'ocean' })).ok).toBe(true);
    expect((await engine.validate('ocean', sunset)).ok).toBe(true);
  });

  test('unprotected themes unload normally', async () => {
    const engine = createEngine();
    await engine.load('sunset', sunset);
    expect(engine.isProtected('sunset')).toBe(false);
    expect(engine.unload('sunset')).toBe(true);
    expect(engine.unload('sunset')).toBe(false);
  });
});

describe('names', () => {
  test('lists loaded themes, sorted', async () => {
    const engine = createEngine();
    await engine.load('sunset', sunset);
    await engine.load('ocean', ocean);
    await engine.load('broken', { nope: true });
    expect(engine.names()).toEqual(['ocean', 'sunset']);
  });
});

describe('dependents', () => {
  test('reloading a base rebuilds the themes that extend it', async () => {
    const engine = createEngine();
    await engine.load('ocean', ocean);
    await engine.load('coral', coral, { extends: 'ocean' });
    await engine.load('coral-sharp', { radius: { card: { $type: 'dimension', $value: { value: 0, unit: 'px' } } } }, { extends: 'coral' });
    const surface = { color: { surface: { $value: srgb(0.9, 0.95, 1) } } };
    const result = await engine.load('ocean', merged(ocean.sets.base.sources[0] as never, surface));
    expect(result.ok && result.dependents.map((dependent) => [dependent.name, dependent.ok])).toEqual([
      ['coral', true],
      ['coral-sharp', true],
    ]);
    expect(engine.getToken('coral', 'color.surface').toHex()).toBe('#e6f2ff');
    expect(engine.getToken('coral-sharp', 'color.surface').toHex()).toBe('#e6f2ff');
    expect(engine.getToken('coral-sharp', 'brand.logo')).toBe('leaf');
    expect(engine.getToken('coral-sharp', 'radius.card').toCss()).toBe('0px');
  });

  test('a dependent that no longer builds keeps its previous version', async () => {
    const engine = createEngine();
    await engine.load('ocean', ocean);
    await engine.load('coral', { color: { primary: { $type: 'color', $value: '{color.surface}' } } }, { extends: 'ocean' });
    const before = engine.getTheme('coral');
    const plain = merged(ocean.sets.base.sources[0] as never, { color: { surface: { $value: '{color.primary}' } } });
    const result = await engine.load('ocean', plain);
    expect(result.ok).toBe(true);
    const [dependent] = result.ok ? result.dependents : [];
    expect(dependent?.ok).toBe(false);
    expect(dependent?.errors[0]?.code).toBe('reference-cycle');
    expect(engine.getTheme('coral')).toBe(before);
  });

  test('circular inheritance is rejected', async () => {
    const engine = createEngine();
    await engine.load('ocean', ocean);
    await engine.load('coral', coral, { extends: 'ocean' });
    const result = await engine.load('ocean', coral, { extends: 'coral' });
    expect(result.ok).toBe(false);
    expect(result.errors[0]?.code).toBe('circular-inheritance');
  });
});

describe('contrast policy', () => {
  test('reject refuses a low-contrast theme and reports the pairs as errors', async () => {
    const engine = createEngine();
    const result = await engine.load('pale', lowContrast(), { contrast: 'reject' });
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([expect.objectContaining({ code: 'low-contrast', severity: 'error', foreground: 'color.text' })]);
    expect(engine.has('pale')).toBe(false);
  });

  test('the engine default can be reject, and a load can relax it', async () => {
    const engine = new ThemeEngine({ contract, contrast: 'reject', logger: new MemoryLogger() });
    expect((await engine.load('pale', lowContrast())).ok).toBe(false);
    const relaxed = await engine.load('pale', lowContrast(), { contrast: 'warn' });
    expect(relaxed.ok).toBe(true);
    expect(relaxed.warnings[0]?.severity).toBe('warning');
  });

  test('passing themes load under reject', async () => {
    expect((await createEngine().load('sunset', sunset, { contrast: 'reject' })).ok).toBe(true);
  });
});
