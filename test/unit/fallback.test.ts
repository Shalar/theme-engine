import { describe, expect, test } from 'vitest';
import ocean from '../fixtures/ocean.json' with { type: 'json' };
import { BorderValue, ColorValue, DimensionValue, ShadowValue } from '../../src/index.js';
import { createEngine, MemoryLogger } from '../helpers/contract.js';

describe('built-in fallback theme', () => {
  test('with no default theme loaded, lookups return values from the built-in fallback', async () => {
    const engine = createEngine({ defaultTheme: 'ocean' });
    expect(engine.getToken('anything', 'brand.logo')).toBe('wave');
    await engine.load('sunset-not-default', { nope: true });
    expect(engine.getToken('missing', 'radius.card').toCss()).toBe('0px');
  });

  test('every contract token returns a valid neutral value of its declared type', () => {
    const engine = createEngine();
    const tokens = engine.getTheme('missing').resolve();
    for (const path of ['color.primary', 'color.accent', 'color.text', 'color.surface'] as const) {
      expect(tokens[path]).toBeInstanceOf(ColorValue);
      const [r, g, b] = tokens[path].toSrgb();
      expect(r === g && g === b).toBe(true);
    }
    expect(tokens['color.text'].toHex()).toBe('#1a1a1a');
    expect(tokens['color.surface'].toHex()).toBe('#ffffff');
    expect(tokens['radius.card']).toBeInstanceOf(DimensionValue);
    expect(tokens['radius.card'].value).toBe(0);
    expect(tokens['shadow.card']).toBeInstanceOf(ShadowValue);
    expect(tokens['shadow.card'].toCss()).toBe('none');
    expect(tokens['border.card']).toBeInstanceOf(BorderValue);
    expect(tokens['border.card'].width.value).toBe(0);
    expect(tokens['brand.logo']).toBe('wave');
    expect(engine.getTheme('missing').toCss()).toMatch(/^:root \{\n/);
  });

  test('one developer warning is logged on first use, and is not repeated', () => {
    const logger = new MemoryLogger();
    const engine = createEngine({ logger });
    expect(logger.messages).toEqual([]);
    engine.getToken('a', 'color.primary');
    engine.getTokens('b', ['radius.card']);
    engine.getTheme('c').toCss();
    expect(logger.messages).toHaveLength(1);
    expect(logger.messages[0]).toContain('fallback');
  });

  test('the fallback is ignored once a default theme is loaded', async () => {
    const logger = new MemoryLogger();
    const engine = createEngine({ defaultTheme: 'ocean', logger });
    expect(engine.getToken('x', 'brand.logo')).toBe('wave');
    await engine.load('ocean', ocean);
    expect(engine.getTheme('x').name).toBe('ocean');
    expect(engine.getToken('x', 'color.primary').toHex()).toBe('#0066cc');
  });

  test('apps cannot select, replace or inherit from it through the public API', async () => {
    const engine = createEngine();
    const fallback = engine.getTheme('missing');
    expect(engine.has(fallback.name)).toBe(false);
    expect((await engine.load(fallback.name, ocean)).errors[0]?.code).toBe('invalid-theme-name');
    expect((await engine.load('child', { radius: {} }, { extends: fallback.name })).errors[0]?.code).toBe('unknown-base');
    engine.unload(fallback.name);
    expect(engine.getTheme('missing')).toBe(fallback);
    expect(Object.isFrozen(fallback)).toBe(true);
  });
});
