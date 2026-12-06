import { describe, expect, test } from 'vitest';
import oceanBackdrop from '../fixtures/ocean-backdrop.json' with { type: 'json' };
import { ImageValue, imageName, themeImageNames } from '../../src/index.js';
import { ThemeRuntime } from '../../src/runtime.js';
import { backdropContract, createBackdropEngine, iconUrl } from '../helpers/backdrop.js';
import { MemoryLogger } from '../helpers/contract.js';

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
const c = (r: number, g: number, b: number): Json => ({ colorSpace: 'srgb', components: [r, g, b] });

/** The ocean theme with its own dark backdrop and dark icon. */
function oceanPerMode(): Record<string, Json> {
  const theme = structuredClone(oceanBackdrop) as unknown as { modifiers: { mode: { contexts: { dark: Record<string, Json>[] } } } };
  const dark = theme.modifiers.mode.contexts.dark[0] as { backdrop: Record<string, Json>; brand?: Json };
  dark.backdrop.image = { $value: 'backdrop-dark' };
  dark.brand = { icon: { $value: 'icon-dark' } };
  return theme;
}

/** A theme extending another that declares the `mode` modifier with only `contexts`. */
function modeOnly(defaultContext: string, contexts: Record<string, Json[]>): Record<string, Json> {
  return { version: '2025.10', modifiers: { mode: { default: defaultContext, contexts } }, resolutionOrder: [{ $ref: '#/modifiers/mode' }] };
}

describe('per-mode images', () => {
  test('light and dark use different images, named per mode', async () => {
    const engine = createBackdropEngine();
    const result = await engine.load('ocean', oceanPerMode(), { images: 'installed' });
    expect(result.errors).toEqual([]);
    const light = engine.getToken('ocean', 'backdrop.image', { mode: 'light' });
    const dark = engine.getToken('ocean', 'backdrop.image', { mode: 'dark' });
    expect([light.name, light.mode]).toEqual(['theme-ocean-backdrop', null]);
    expect([dark.name, dark.mode]).toEqual(['theme-ocean-backdrop-dark', 'dark']);
    expect(engine.getToken('ocean', 'brand.icon', { mode: 'dark' }).name).toBe('theme-ocean-icon-dark');
    const css = engine.getTheme('ocean').toCss();
    expect(css).toContain('url("/api/icons/custom/theme-ocean-backdrop")');
    expect(css).toContain('url("/api/icons/custom/theme-ocean-backdrop-dark")');
    expect(engine.imagesInUse()).toEqual(['theme-ocean-backdrop', 'theme-ocean-backdrop-dark', 'theme-ocean-icon', 'theme-ocean-icon-dark']);
  });

  test('a theme loaded without its images reports each missing file', async () => {
    const engine = createBackdropEngine();
    const result = await engine.load('ocean', oceanPerMode());
    expect(result.errors.map((error) => (/the "([a-z-]+)" image/.exec(error.message))?.[1])).toEqual([
      'backdrop',
      'icon',
      'backdrop-dark',
      'icon-dark',
    ]);
  });

  test('only -light and -dark suffixes, for the matching slot, are accepted', async () => {
    const engine = createBackdropEngine();
    for (const [path, value] of [
      ['image', 'backdrop-dim'],
      ['image', 'icon-dark'],
      ['image', 'backdrop-'],
      ['image', 'backdrop-dark-dark'],
      ['image', 'Backdrop-dark'],
    ] as const) {
      const theme = oceanPerMode() as { sets: { base: { sources: { backdrop: Record<string, Json> }[] } } };
      const base = theme.sets.base.sources[0];
      if (base !== undefined) {
        base.backdrop[path] = { $type: 'string', $value: value };
      }
      const result = await engine.validate('ocean', theme, { images: 'installed' });
      expect(result.ok, value).toBe(false);
      expect(result.errors[0]?.message, value).toMatch(/"backdrop", "backdrop-light", "backdrop-dark" or "none"/);
    }
  });

  test('image names cannot collide across owners, slots and modes', () => {
    const names = new Set<string>();
    let count = 0;
    for (const owner of ['a', 'a-icon', 'a-backdrop', 'a-dark', 'a-icon-dark', 'a-light']) {
      for (const slot of ['backdrop', 'icon'] as const) {
        for (const mode of [null, 'light', 'dark'] as const) {
          names.add(imageName(owner, slot, mode));
          count += 1;
        }
      }
    }
    expect(names.size).toBe(count);
  });

  test('a mode is only valid together with a slot', () => {
    expect(() => new ImageValue(null, null, 'dark')).toThrow(TypeError);
    expect(() => new ImageValue('icon', 'a', 'dim' as never)).toThrow(TypeError);
    expect(new ImageValue('icon', 'a', 'light').toJSON()).toEqual({ slot: 'icon', owner: 'a', mode: 'light' });
    expect(new ImageValue('icon', 'a').toJSON()).toEqual({ slot: 'icon', owner: 'a' });
  });

  test('snapshots round-trip per-mode images, and forged modes are refused', async () => {
    const engine = createBackdropEngine();
    await engine.load('ocean', oceanPerMode(), { images: 'installed' });
    const snapshot = JSON.parse(JSON.stringify(engine.getTheme('ocean').toSnapshot())) as { variants: { input: { mode: string }; tokens: [string, unknown][] }[] };
    const runtime = new ThemeRuntime({ contract: backdropContract, imageUrl: iconUrl, logger: new MemoryLogger() });
    expect(runtime.loadSnapshot('ocean', snapshot).errors).toEqual([]);
    expect(runtime.getTheme('ocean').toCss()).toBe(engine.getTheme('ocean').toCss());
    expect(runtime.getToken('ocean', 'backdrop.image', { mode: 'dark' }).name).toBe('theme-ocean-backdrop-dark');
    for (const forgedValue of [
      { slot: 'backdrop', owner: 'ocean', mode: 'dim' },
      { slot: 'backdrop', owner: 'ocean', mode: null },
      { slot: 'backdrop', owner: 'ocean', mode: 'dark', extra: 1 },
      { slot: 'backdrop', owner: 'ocean', extra: 'dark' },
    ]) {
      const forged = structuredClone(snapshot);
      const entry = forged.variants.find((variant) => variant.input.mode === 'dark')?.tokens.find(([path]) => path === 'backdrop.image');
      if (entry !== undefined) {
        entry[1] = forgedValue;
      }
      const fresh = new ThemeRuntime({ contract: backdropContract, imageUrl: iconUrl, logger: new MemoryLogger() });
      expect(fresh.loadSnapshot('ocean', forged).ok, JSON.stringify(forgedValue)).toBe(false);
    }
  });

  test('replacing a theme reports a dropped per-mode image as stale', async () => {
    const engine = createBackdropEngine();
    await engine.load('ocean', oceanPerMode(), { images: 'installed' });
    const replaced = await engine.load('ocean', oceanBackdrop, { images: 'installed' });
    expect(replaced.ok && replaced.staleImages).toEqual(['theme-ocean-backdrop-dark', 'theme-ocean-icon-dark']);
  });
});

describe('single-mode themes', () => {
  test('a theme can declare a single mode', async () => {
    const engine = createBackdropEngine();
    const theme = structuredClone(oceanBackdrop) as unknown as { modifiers: { mode: { default: string; contexts: Record<string, unknown> } } };
    theme.modifiers.mode.default = 'dark';
    delete theme.modifiers.mode.contexts.light;
    const result = await engine.load('night', theme, { images: 'installed' });
    expect(result.errors).toEqual([]);
    expect(engine.getTheme('night').modifiers).toEqual([{ name: 'mode', contexts: ['dark'], defaultContext: 'dark' }]);
    expect(engine.getTheme('night').variants.map((variant) => variant.input)).toEqual([{ mode: 'dark' }]);
    // Asking for light falls back to the only mode.
    expect(engine.getToken('night', 'color.surface', { mode: 'light' })).toEqual(engine.getToken('night', 'color.surface', { mode: 'dark' }));
  });

  test('a child declaring only dark does not inherit light, but keeps the base dark tokens', async () => {
    const engine = createBackdropEngine();
    await engine.load('ocean', oceanPerMode(), { images: 'installed' });
    const child = await engine.load('abyss', modeOnly('dark', { dark: [{ color: { accent: { $type: 'color', $value: c(0.1, 0.2, 0.4) } } }] }), {
      extends: 'ocean',
    });
    expect(child.errors).toEqual([]);
    const theme = engine.getTheme('abyss');
    expect(theme.modifiers).toEqual([{ name: 'mode', contexts: ['dark'], defaultContext: 'dark' }]);
    expect(theme.variants.map((variant) => variant.input)).toEqual([{ mode: 'dark' }]);
    expect(engine.getToken('abyss', 'color.surface')).toEqual(engine.getToken('ocean', 'color.surface', { mode: 'dark' }));
    expect(engine.getToken('abyss', 'backdrop.image').name).toBe('theme-ocean-backdrop-dark');
    expect(theme.toCss()).not.toContain('data-mode="light"');
  });

  test('a child declaring only light does not inherit dark', async () => {
    const engine = createBackdropEngine();
    await engine.load('ocean', oceanPerMode(), { images: 'installed' });
    const child = await engine.load('shallows', modeOnly('light', { light: [] }), { extends: 'ocean' });
    expect(child.errors).toEqual([]);
    expect(engine.getTheme('shallows').modifiers).toEqual([{ name: 'mode', contexts: ['light'], defaultContext: 'light' }]);
    expect(engine.getToken('shallows', 'backdrop.image').name).toBe('theme-ocean-backdrop');
    expect(engine.imagesInUse()).toContain('theme-ocean-backdrop');
  });

  test('a child that does not declare the modifier keeps every base mode', async () => {
    const engine = createBackdropEngine();
    await engine.load('ocean', oceanPerMode(), { images: 'installed' });
    await engine.load('reef', { color: { accent: { $type: 'color', $value: c(1, 0.5, 0.4) } } }, { extends: 'ocean' });
    expect(engine.getTheme('reef').modifiers).toEqual([{ name: 'mode', contexts: ['light', 'dark'], defaultContext: 'light' }]);
  });

  test('a child listing both modes keeps both, with its own default', async () => {
    const engine = createBackdropEngine();
    await engine.load('ocean', oceanPerMode(), { images: 'installed' });
    await engine.load('tide', modeOnly('dark', { light: [], dark: [] }), { extends: 'ocean' });
    expect(engine.getTheme('tide').modifiers).toEqual([{ name: 'mode', contexts: ['light', 'dark'], defaultContext: 'dark' }]);
    expect(engine.getToken('tide', 'backdrop.image').name).toBe('theme-ocean-backdrop-dark');
  });
});

describe('themeImageNames', () => {
  test('lists every name a theme can own, and none of a theme with a longer name', () => {
    expect(themeImageNames('ocean')).toEqual([
      'theme-ocean-backdrop',
      'theme-ocean-backdrop-light',
      'theme-ocean-backdrop-dark',
      'theme-ocean-icon',
      'theme-ocean-icon-light',
      'theme-ocean-icon-dark',
      'theme-ocean-backdrop-narrow',
      'theme-ocean-backdrop-narrow-light',
      'theme-ocean-backdrop-narrow-dark',
    ]);
    expect(themeImageNames('ocean').some((name) => themeImageNames('ocean-deep').includes(name))).toBe(false);
  });
});
