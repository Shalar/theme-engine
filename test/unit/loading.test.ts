import { describe, expect, test } from 'vitest';
import ocean from '../fixtures/ocean.json' with { type: 'json' };
import sunset from '../fixtures/sunset.json' with { type: 'json' };
import { BorderValue, ColorValue, DimensionValue, ShadowValue } from '../../src/index.js';
import { createEngine, MemoryLogger } from '../helpers/contract.js';
import { merged, srgb, sunsetTheme } from '../helpers/themes.js';

describe('loading and lookups', () => {
  test('a valid theme loads under its name, and each token type resolves to its typed value', async () => {
    const engine = createEngine();
    const result = await engine.load('sunset', sunset);
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(engine.has('sunset')).toBe(true);

    const primary = engine.getToken('sunset', 'color.primary');
    expect(primary).toBeInstanceOf(ColorValue);
    expect(primary.colorSpace).toBe('srgb');
    expect(primary.components).toEqual([0.9, 0.35, 0.1]);
    expect(primary.toHex()).toBe('#e6591a');

    const radius = engine.getToken('sunset', 'radius.card');
    expect(radius).toBeInstanceOf(DimensionValue);
    expect([radius.value, radius.unit]).toEqual([0.75, 'rem']);

    const shadow = engine.getToken('sunset', 'shadow.card');
    expect(shadow).toBeInstanceOf(ShadowValue);
    expect(shadow.layers).toHaveLength(2);
    expect(shadow.layers[1]?.inset).toBe(true);

    const border = engine.getToken('sunset', 'border.card');
    expect(border).toBeInstanceOf(BorderValue);
    expect(border.style).toBe('dashed');
    expect(border.color.colorSpace).toBe('oklch');

    expect(engine.getToken('sunset', 'brand.logo')).toBe('sun');
  });

  test('resolved values are frozen', async () => {
    const engine = createEngine();
    await engine.load('sunset', sunset);
    const tokens = engine.getTheme('sunset').resolve();
    expect(Object.isFrozen(tokens)).toBe(true);
    expect(Object.isFrozen(tokens['color.primary'])).toBe(true);
    expect(Object.isFrozen(tokens['color.primary'].components)).toBe(true);
  });

  test('a JSON string source is accepted too', async () => {
    const engine = createEngine();
    const result = await engine.load('sunset', JSON.stringify(sunset));
    expect(result.ok).toBe(true);
  });

  test('getTheme returns the full named theme, and two loaded themes stay separate', async () => {
    const engine = createEngine();
    await engine.load('sunset', sunset);
    await engine.load('ocean', ocean);
    const sunsetTokens = engine.getTheme('sunset').resolve();
    const oceanTokens = engine.getTheme('ocean').resolve();
    expect(engine.getTheme('sunset').name).toBe('sunset');
    expect(engine.getTheme('ocean').name).toBe('ocean');
    expect(Object.keys(sunsetTokens).sort()).toEqual([
      'border.card',
      'brand.logo',
      'color.accent',
      'color.primary',
      'color.surface',
      'color.text',
      'radius.button',
      'radius.card',
      'shadow.card',
    ]);
    expect(sunsetTokens['brand.logo']).toBe('sun');
    expect(oceanTokens['brand.logo']).toBe('wave');
    expect(sunsetTokens['color.primary'].toHex()).not.toBe(oceanTokens['color.primary'].toHex());
  });

  test('getToken returns the right value for each theme and variant, and references return their final value', async () => {
    const engine = createEngine();
    await engine.load('sunset', sunset);
    await engine.load('ocean', ocean);
    expect(engine.getToken('ocean', 'color.primary').toHex()).toBe('#0066cc');
    expect(engine.getToken('ocean', 'color.primary', { mode: 'dark' }).toHex()).toBe('#66b3ff');
    expect(engine.getToken('ocean', 'color.accent', { mode: 'dark' }).toHex()).toBe('#66b3ff');
    expect(engine.getToken('ocean', 'radius.button').toCss()).toBe('8px');
    expect(engine.getToken('sunset', 'color.primary', { mode: 'dark' }).toHex()).toBe('#e6591a');
    expect(engine.getToken('sunset', 'border.card').color).toEqual(engine.getToken('sunset', 'color.accent'));
  });

  test('getTokens returns exactly the requested paths with the right types', async () => {
    const engine = createEngine();
    await engine.load('ocean', ocean);
    const selection = engine.getTokens('ocean', ['color.primary', 'radius.card', 'brand.logo'], { mode: 'dark' });
    expect(Object.keys(selection).sort()).toEqual(['brand.logo', 'color.primary', 'radius.card']);
    expect(selection['color.primary']).toBeInstanceOf(ColorValue);
    expect(selection['color.primary'].toHex()).toBe('#66b3ff');
    expect(selection['radius.card']).toBeInstanceOf(DimensionValue);
    expect(selection['brand.logo']).toBe('wave');
  });

  test('an unknown theme name falls back to the default, and has reports it as missing', async () => {
    const logger = new MemoryLogger();
    const engine = createEngine({ defaultTheme: 'ocean', logger });
    await engine.load('ocean', ocean);
    expect(engine.has('deleted-theme')).toBe(false);
    expect(engine.getTheme('deleted-theme').name).toBe('ocean');
    expect(engine.getToken('deleted-theme', 'brand.logo')).toBe('wave');
    expect(engine.getToken('deleted-theme', 'color.primary', { mode: 'dark' }).toHex()).toBe('#66b3ff');
    expect(logger.messages).toEqual([]);
  });

  test('a failed reload keeps the previous valid theme', async () => {
    const engine = createEngine();
    await engine.load('sunset', sunset);
    const broken = merged(sunsetTheme(), { color: { primary: { $value: 'not a color' } } });
    const result = await engine.load('sunset', broken);
    expect(result.ok).toBe(false);
    expect(engine.has('sunset')).toBe(true);
    expect(engine.getToken('sunset', 'color.primary').toHex()).toBe('#e6591a');
  });

  test('a successful reload replaces the theme', async () => {
    const engine = createEngine();
    await engine.load('sunset', sunset);
    const result = await engine.load('sunset', merged(sunsetTheme(), { color: { primary: { $value: srgb(0, 0, 0) } } }));
    expect(result.ok).toBe(true);
    expect(engine.getToken('sunset', 'color.primary').toHex()).toBe('#000000');
  });

  test('unload removes a theme', async () => {
    const engine = createEngine({ defaultTheme: 'ocean' });
    await engine.load('ocean', ocean);
    await engine.load('sunset', sunset);
    engine.unload('sunset');
    expect(engine.has('sunset')).toBe(false);
    expect(engine.getTheme('sunset').name).toBe('ocean');
    expect(() => {
      engine.unload('never-loaded');
    }).not.toThrow();
  });

  test('concurrent loads run in call order', async () => {
    const engine = createEngine();
    const first = engine.load('sunset', sunset);
    const second = engine.load('sunset', merged(sunsetTheme(), { brand: { logo: { $value: 'leaf' } } }));
    await Promise.all([first, second]);
    expect(engine.getToken('sunset', 'brand.logo')).toBe('leaf');
  });

  test('invalid theme names are reported, not thrown', async () => {
    const engine = createEngine();
    for (const name of ['', 'has space', '"]{}', 'a'.repeat(65), '(fallback)']) {
      const result = await engine.load(name, sunset);
      expect(result.ok).toBe(false);
      expect(result.errors[0]?.code).toBe('invalid-theme-name');
    }
  });

  test('cssVar returns the same variable name that toCss generates', async () => {
    for (const cssPrefix of [undefined, 'app']) {
      const engine = createEngine(cssPrefix === undefined ? {} : { cssPrefix });
      await engine.load('ocean', ocean);
      const theme = engine.getTheme('ocean');
      const css = theme.toCss();
      for (const path of ['color.primary', 'radius.card', 'shadow.card', 'border.card'] as const) {
        const reference = theme.cssVar(path);
        const name = /^var\((--[a-z0-9-]+)\)$/.exec(reference)?.[1];
        expect(name).toBeDefined();
        expect(css).toContain(`  ${name ?? ''}: `);
      }
      expect(theme.cssVar('color.primary')).toBe(cssPrefix === undefined ? 'var(--color-primary)' : 'var(--app-color-primary)');
    }
  });

  test('diagnostics carry the file label', async () => {
    const engine = createEngine();
    const result = await engine.load('sunset', merged(sunsetTheme(), { color: { primary: { $value: 7 } } }), {
      file: 'themes/sunset.json',
    });
    expect(result.errors[0]?.file).toBe('themes/sunset.json');
  });
});
