import { describe, expect, test } from 'vitest';
import coral from '../fixtures/ocean-coral.json' with { type: 'json' };
import ocean from '../fixtures/ocean.json' with { type: 'json' };
import { createEngine } from '../helpers/contract.js';
import { srgb } from '../helpers/themes.js';

describe('variants', () => {
  test('light and dark variants resolve to different values from one document', async () => {
    const engine = createEngine();
    const result = await engine.load('ocean', ocean);
    expect(result.ok).toBe(true);
    const theme = engine.getTheme('ocean');
    expect(theme.variants.map((variant) => [variant.id, variant.isDefault])).toEqual([
      ['mode=light', true],
      ['mode=dark', false],
    ]);
    const light = theme.resolve({ mode: 'light' });
    const dark = theme.resolve({ mode: 'dark' });
    expect(light['color.surface'].toHex()).toBe('#ffffff');
    expect(dark['color.surface'].toHex()).toBe('#0a121f');
    expect(light['color.text'].toHex()).not.toBe(dark['color.text'].toHex());
    expect(light['radius.card']).toEqual(dark['radius.card']);
  });

  test('missing or unknown modifier values use the default variant', async () => {
    const engine = createEngine();
    await engine.load('ocean', ocean);
    const theme = engine.getTheme('ocean');
    expect(theme.resolve()).toBe(theme.resolve({ mode: 'light' }));
    expect(theme.resolve({ mode: 'neon' })).toBe(theme.resolve({ mode: 'light' }));
    expect(theme.resolve({ contrast: 'high' })).toBe(theme.resolve({ mode: 'light' }));
  });

  test('inline resolver entries and multiple modifiers are supported', async () => {
    const engine = createEngine();
    const base = (ocean.sets.base.sources[0] ?? {}) as Record<string, unknown>;
    const result = await engine.load('multi', {
      version: '2025.10',
      resolutionOrder: [
        { type: 'set', name: 'base', sources: [base] },
        { type: 'modifier', name: 'mode', default: 'light', contexts: { light: [], dark: [{ color: { surface: { $value: srgb(0, 0, 0) } } }] } },
        { type: 'modifier', name: 'contrast', contexts: { normal: [], high: [{ color: { text: { $value: srgb(0, 0, 0) } } }] } },
      ],
    });
    expect(result.ok).toBe(true);
    const theme = engine.getTheme('multi');
    expect(theme.variants.map((variant) => variant.id)).toEqual([
      'mode=light,contrast=normal',
      'mode=light,contrast=high',
      'mode=dark,contrast=normal',
      'mode=dark,contrast=high',
    ]);
    expect(theme.resolve({ mode: 'dark', contrast: 'high' })['color.surface'].toHex()).toBe('#000000');
    expect(theme.resolve({ contrast: 'high' })['color.text'].toHex()).toBe('#000000');
  });

  test('too many variant combinations are rejected', async () => {
    const engine = createEngine();
    const contexts = Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((name) => [name, []]));
    const base = (ocean.sets.base.sources[0] ?? {}) as Record<string, unknown>;
    const result = await engine.load('wide', {
      version: '2025.10',
      resolutionOrder: [
        { type: 'set', name: 'base', sources: [base] },
        { type: 'modifier', name: 'one', contexts },
        { type: 'modifier', name: 'two', contexts },
      ],
    });
    expect(result.errors[0]?.code).toBe('too-many-variants');
  });

  test('modifier and context names are restricted, and "theme" is reserved', async () => {
    const engine = createEngine();
    for (const [name, context] of [['theme', 'dark'], ['Mode', 'dark'], ['mode', 'Dark Mode']] as const) {
      const result = await engine.load('bad', {
        version: '2025.10',
        resolutionOrder: [{ type: 'modifier', name, contexts: { [context]: [] } }],
      });
      expect(result.ok).toBe(false);
      expect(result.errors[0]?.code).toBe('invalid-name');
    }
  });
});

describe('inheritance', () => {
  test('a child theme overrides only the tokens it sets and inherits the rest', async () => {
    const engine = createEngine();
    await engine.load('ocean', ocean);
    const result = await engine.load('coral', coral, { extends: 'ocean' });
    expect(result.ok).toBe(true);
    const child = engine.getTheme('coral');
    expect(child.resolve()['color.primary'].toHex()).toBe('#ff804f');
    expect(child.resolve()['brand.logo']).toBe('leaf');
    expect(child.resolve()['color.surface'].toHex()).toBe('#ffffff');
    expect(child.resolve()['radius.card'].toCss()).toBe('8px');
    // The base's references now resolve to the child's override.
    expect(child.resolve()['color.accent'].toHex()).toBe('#ff804f');
    // The base's variants are inherited, with the child's own layer applied after them.
    expect(child.variants.map((variant) => variant.id)).toEqual(['mode=light', 'mode=dark']);
    expect(child.resolve({ mode: 'dark' })['color.surface'].toHex()).toBe('#0a121f');
    expect(child.resolve({ mode: 'dark' })['color.primary'].toHex()).toBe('#ff804f');
  });

  test('loading a child theme does not change its base theme', async () => {
    const engine = createEngine();
    await engine.load('ocean', ocean);
    const before = engine.getTheme('ocean');
    const cssBefore = before.toCss();
    await engine.load('coral', coral, { extends: 'ocean' });
    const after = engine.getTheme('ocean');
    expect(after).toBe(before);
    expect(after.toCss()).toBe(cssBefore);
    expect(after.resolve()['color.primary'].toHex()).toBe('#0066cc');
    expect(after.resolve()['brand.logo']).toBe('wave');
  });

  test('inheritance chains work across several levels', async () => {
    const engine = createEngine();
    await engine.load('ocean', ocean);
    await engine.load('coral', coral, { extends: 'ocean' });
    const result = await engine.load('coral-sharp', { radius: { card: { $type: 'dimension', $value: { value: 0, unit: 'px' } } } }, { extends: 'coral' });
    expect(result.ok).toBe(true);
    const tokens = engine.getTheme('coral-sharp').resolve();
    expect(tokens['radius.card'].toCss()).toBe('0px');
    expect(tokens['radius.button'].toCss()).toBe('0px');
    expect(tokens['brand.logo']).toBe('leaf');
  });

  test('a child of a missing base, or of itself, is rejected', async () => {
    const engine = createEngine();
    expect((await engine.load('coral', coral, { extends: 'ocean' })).errors[0]?.code).toBe('unknown-base');
    await engine.load('ocean', ocean);
    expect((await engine.load('ocean', coral, { extends: 'ocean' })).errors[0]?.code).toBe('unknown-base');
  });

  test('a child cannot add tokens the contract does not declare', async () => {
    const engine = createEngine();
    await engine.load('ocean', ocean);
    const result = await engine.load('extra', { color: { extra: { $type: 'color', $value: { colorSpace: 'srgb', components: [0, 0, 0] } } } }, { extends: 'ocean' });
    expect(result.errors[0]).toMatchObject({ code: 'undeclared-token', tokenPath: 'color.extra', file: 'extra.json' });
  });
});
