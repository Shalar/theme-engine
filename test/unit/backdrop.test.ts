import { describe, expect, test } from 'vitest';
import oceanBackdrop from '../fixtures/ocean-backdrop.json' with { type: 'json' };
import {
  AngleValue,
  defineContract,
  GradientValue,
  ImageValue,
  ThemeConfigError,
  ThemeEngine,
  token,
  type ContrastWarning,
} from '../../src/index.js';
import { ThemeRuntime } from '../../src/runtime.js';
import { backdropContract, createBackdropEngine, iconUrl } from '../helpers/backdrop.js';
import { MemoryLogger } from '../helpers/contract.js';

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
const c = (r: number, g: number, b: number, alpha = 1): Json => ({ colorSpace: 'srgb', components: [r, g, b], alpha });

/** A plain (no modifiers) theme for the backdrop contract; `patch` replaces whole groups. */
function plainTheme(patch: Record<string, Json> = {}): Record<string, Json> {
  return {
    color: { $type: 'color', text: { $value: c(0, 0, 0) }, surface: { $value: c(1, 1, 1) }, accent: { $value: c(0.9, 0.9, 1) } },
    backdrop: {
      gradient: { $type: 'gradient', $value: [{ color: '{color.surface}', position: 0 }, { color: '{color.accent}', position: 1 }] },
      'gradient-shape': { $type: 'string', $value: 'linear' },
      'gradient-angle': { $type: 'number', $value: 90 },
      image: { $type: 'string', $value: 'none' },
      layout: { $type: 'string', $value: 'tile' },
      'tile-size': { $type: 'dimension', $value: { value: 0, unit: 'px' } },
    },
    brand: { icon: { $type: 'string', $value: 'none' } },
    ...patch,
  };
}

function withBackdrop(fields: Record<string, Json>): Record<string, Json> {
  const theme = plainTheme();
  return { ...theme, backdrop: { ...(theme.backdrop as Record<string, Json>), ...fields } };
}

describe('gradients, angles and images', () => {
  test('a bundled theme resolves per mode, with typed values', async () => {
    const engine = createBackdropEngine();
    const result = await engine.load('ocean', oceanBackdrop, { images: 'installed' });
    expect(result.errors).toEqual([]);
    const light = engine.getToken('ocean', 'backdrop.gradient');
    expect(light).toBeInstanceOf(GradientValue);
    expect(light.stops.map((stop) => stop.position)).toEqual([0, 1]);
    expect(light.stops[0]?.color.toHex()).toBe('#ffffff');
    const dark = engine.getToken('ocean', 'backdrop.gradient', { mode: 'dark' });
    expect(dark.stops).toHaveLength(3);
    expect(dark.stops[0]?.color.toHex()).toBe(engine.getToken('ocean', 'color.surface', { mode: 'dark' }).toHex());
    expect(engine.getToken('ocean', 'backdrop.gradient-angle')).toEqual(new AngleValue(135));
    const image = engine.getToken('ocean', 'backdrop.image');
    expect(image).toBeInstanceOf(ImageValue);
    expect(image.name).toBe('theme-ocean-backdrop');
    expect(engine.getToken('ocean', 'brand.icon').name).toBe('theme-ocean-icon');
  });

  test('toCss matches the snapshot: tile in light mode, cover and radial in dark mode', async () => {
    const engine = createBackdropEngine();
    await engine.load('ocean', oceanBackdrop, { images: 'installed' });
    const css = engine.getTheme('ocean').toCss();
    await expect(css).toMatchFileSnapshot('../snapshots/ocean-backdrop.css');
    expect(css).toContain('--backdrop-layers: url("/api/icons/custom/theme-ocean-backdrop"), linear-gradient(135deg,');
    expect(css).toContain('--backdrop-repeat: repeat, no-repeat;');
    expect(css).toContain('--backdrop-size: 96px, 100% 100%;');
    expect(css).toContain('--backdrop-size: cover, 100% 100%;');
    expect(css).toContain('radial-gradient(');
    expect(css).toContain('--brand-icon: url("/api/icons/custom/theme-ocean-icon");');
  });

  test('without imageUrl, images are left out and the gradient is the only layer', async () => {
    const engine = new ThemeEngine({ contract: backdropContract, logger: new MemoryLogger() });
    await engine.load('ocean', oceanBackdrop, { images: 'installed' });
    const css = engine.getTheme('ocean').toCss();
    expect(css).not.toMatch(/url\(|--backdrop-image|--brand-icon/);
    expect(css).toMatch(/--backdrop-layers: linear-gradient\(135deg, [^;]+\);\n {2}--backdrop-repeat: no-repeat;/);
  });

  test('a theme with no image and no gradient layer writes neutral backdrop properties', async () => {
    const contract = defineContract(
      { 'backdrop.image': token.image('backdrop'), 'backdrop.layout': token.id(['cover']) },
      { backdrop: { image: 'backdrop.image', layout: 'backdrop.layout' } },
    );
    const engine = new ThemeEngine({ contract, imageUrl: iconUrl, logger: new MemoryLogger() });
    const result = await engine.load('plain', {
      backdrop: { image: { $type: 'string', $value: 'none' }, layout: { $type: 'string', $value: 'cover' } },
    });
    expect(result.errors).toEqual([]);
    const css = engine.getTheme('plain').toCss();
    expect(css).toContain('--backdrop-image: none;');
    expect(css).toContain('--backdrop-layers: none;');
    expect(css).toContain('--backdrop-repeat: repeat;');
  });

  test('an unsafe imageUrl result is refused when writing CSS', async () => {
    for (const bad of ['//evil.example/x', '/a/../b', '/a"b', '/a)b', 'javascript:alert(1)', 'https://x.example/a', '/a b', '/./a']) {
      const engine = createBackdropEngine({ imageUrl: () => bad });
      await engine.load('ocean', oceanBackdrop, { images: 'installed' });
      expect(() => engine.getTheme('ocean').toCss()).toThrow(ThemeConfigError);
    }
  });

  test('a theme that uses images needs them, or images: "installed"', async () => {
    const engine = createBackdropEngine();
    const result = await engine.load('ocean', oceanBackdrop);
    expect(result.ok).toBe(false);
    expect(result.errors.map((error) => [error.code, error.tokenPath])).toEqual([
      ['missing-image', 'backdrop.image'],
      ['missing-image', 'brand.icon'],
    ]);
  });

  test('only themes with lowercase names can own images', async () => {
    const engine = createBackdropEngine();
    const result = await engine.load('Ocean_1', oceanBackdrop, { images: 'installed' });
    expect(result.ok).toBe(false);
    expect(result.errors[0]?.message).toMatch(/lowercase names/);
    // Themes without images keep the wider name rules.
    expect((await engine.load('Plain_1', plainTheme())).ok).toBe(true);
  });

  test('image tokens accept only their slot or "none", never aliases', async () => {
    const engine = createBackdropEngine();
    for (const value of ['icon', 'https://x.example/a.png', 'backdrop.png', '{brand.icon}']) {
      const result = await engine.validate('ocean', withBackdrop({ image: { $type: 'string', $value: value } }), { images: 'installed' });
      expect(result.ok, value).toBe(false);
    }
  });

  test('a child theme inherits its base image, owned by the base', async () => {
    const engine = createBackdropEngine();
    await engine.load('ocean', oceanBackdrop, { images: 'installed' });
    const child = await engine.load('reef', { color: { accent: { $type: 'color', $value: c(1, 0.5, 0.4) } } }, { extends: 'ocean' });
    expect(child.errors).toEqual([]);
    expect(engine.getToken('reef', 'backdrop.image').name).toBe('theme-ocean-backdrop');
    expect(child.ok && child.images).toEqual([]);
  });

  test('replacing a theme reports images it no longer uses', async () => {
    const engine = createBackdropEngine();
    await engine.load('ocean', oceanBackdrop, { images: 'installed' });
    const replaced = await engine.load('ocean', plainTheme());
    expect(replaced.ok && replaced.staleImages).toEqual(['theme-ocean-backdrop', 'theme-ocean-icon']);
    const again = await engine.load('ocean', plainTheme());
    expect(again.ok && again.staleImages).toEqual([]);
  });

  test('images a dependent still uses are never reported stale (failed rebuild keeps the old dependent)', async () => {
    const engine = createBackdropEngine();
    await engine.load('ocean', oceanBackdrop, { images: 'installed' });
    // The child refuses low contrast; the new base has it (allowed for the base under 'warn'), so the child's rebuild fails.
    const child = await engine.load('reef', { color: { accent: { $type: 'color', $value: c(1, 0.5, 0.4) } } }, { extends: 'ocean', contrast: 'reject' });
    expect(child.errors).toEqual([]);
    const darkBase = plainTheme();
    darkBase.color = { $type: 'color', text: { $value: c(0.1, 0.1, 0.1) }, surface: { $value: c(0.05, 0.05, 0.05) }, accent: { $value: c(0.1, 0.1, 0.1) } };
    const preview = await engine.validate('ocean', darkBase);
    expect(preview.ok && preview.staleImages).toEqual([]);
    const replaced = await engine.load('ocean', darkBase);
    expect(replaced.ok && replaced.dependents.map((dependent) => [dependent.name, dependent.ok])).toEqual([['reef', false]]);
    expect(replaced.ok && replaced.staleImages).toEqual([]);
    expect(engine.getToken('reef', 'backdrop.image').name).toBe('theme-ocean-backdrop');
    expect(engine.imagesInUse()).toEqual(['theme-ocean-backdrop', 'theme-ocean-icon']);
  });

  test('once no dependent uses them, dropped images are reported stale', async () => {
    const engine = createBackdropEngine();
    await engine.load('ocean', oceanBackdrop, { images: 'installed' });
    await engine.load('reef', { color: { accent: { $type: 'color', $value: c(1, 0.5, 0.4) } } }, { extends: 'ocean' });
    const replaced = await engine.load('ocean', plainTheme());
    expect(replaced.ok && replaced.dependents.map((dependent) => dependent.ok)).toEqual([true]);
    expect(replaced.ok && replaced.staleImages).toEqual(['theme-ocean-backdrop', 'theme-ocean-icon']);
    expect(engine.imagesInUse()).toEqual([]);
  });

  test('after unload, imagesInUse still lists images that dependents inherited', async () => {
    const engine = createBackdropEngine();
    await engine.load('ocean', oceanBackdrop, { images: 'installed' });
    await engine.load('reef', { color: { accent: { $type: 'color', $value: c(1, 0.5, 0.4) } } }, { extends: 'ocean' });
    expect(engine.unload('ocean')).toBe(true);
    expect(engine.imagesInUse()).toEqual(['theme-ocean-backdrop', 'theme-ocean-icon']);
    expect(engine.unload('reef')).toBe(true);
    expect(engine.imagesInUse()).toEqual([]);
  });

  test('invalid gradients and angles are refused', async () => {
    const engine = createBackdropEngine();
    const stops = (...positions: number[]): Json => positions.map((position) => ({ color: c(1, 1, 1), position }));
    const cases: Record<string, Json>[] = [
      { gradient: { $type: 'gradient', $value: stops(0) } },
      { gradient: { $type: 'gradient', $value: stops(0, 0.6, 0.4) } },
      { gradient: { $type: 'gradient', $value: stops(0, 1.5) } },
      { gradient: { $type: 'gradient', $value: stops(...Array.from({ length: 17 }, (_, index) => index / 16)) } },
      { gradient: { $type: 'gradient', $value: [{ color: c(1, 1, 1), position: 0 }, { color: '#fff', position: 1 }] } },
      { gradient: { $type: 'gradient', $value: { color: c(1, 1, 1), position: 0 } } },
      { gradient: { $type: 'gradient', $value: null } },
      { gradient: { $type: 'color', $value: c(1, 1, 1) } },
      { gradient: { $type: 'gradient', $value: [{ color: null, position: 0 }, { color: c(1, 1, 1), position: 1 }] } },
      { gradient: { $type: 'gradient', $value: [{ color: c(1, 1, 1), position: null }, { color: c(1, 1, 1), position: 1 }] } },
      { 'gradient-angle': { $type: 'number', $value: 361 } },
      { 'gradient-angle': { $type: 'number', $value: '90deg' } },
      { 'gradient-shape': { $type: 'string', $value: 'conic' } },
    ];
    for (const fields of cases) {
      const result = await engine.validate('ocean', withBackdrop(fields));
      expect(result.ok, JSON.stringify(fields)).toBe(false);
      expect(result.errors.map((error) => error.code)).not.toContain('parser-error');
    }
  });

  test('contrast is checked against every gradient stop, per mode', async () => {
    const engine = createBackdropEngine({ contrast: 'reject' });
    const light = withBackdrop({
      gradient: { $type: 'gradient', $value: [{ color: c(1, 1, 1), position: 0 }, { color: c(0.1, 0.1, 0.1), position: 1 }] },
    });
    const result = await engine.validate('ocean', light);
    expect(result.ok).toBe(false);
    const finding = result.errors[0] as ContrastWarning;
    expect(finding).toMatchObject({ code: 'low-contrast', background: 'backdrop.gradient', stop: 1, severity: 'error' });
    expect(finding.message).toMatch(/at gradient stop 2/);
  });

  test('translucent stops are composited over the "under" color', async () => {
    const engine = createBackdropEngine({ contrast: 'reject' });
    // Nearly transparent black over white reads as white: fine for black text.
    const translucent = withBackdrop({
      gradient: { $type: 'gradient', $value: [{ color: c(1, 1, 1), position: 0 }, { color: c(0, 0, 0, 0.05), position: 1 }] },
    });
    expect((await engine.validate('ocean', translucent)).ok).toBe(true);
  });

  test('snapshots round-trip through the runtime with identical CSS', async () => {
    const engine = createBackdropEngine();
    await engine.load('ocean', oceanBackdrop, { images: 'installed' });
    const snapshot = engine.getTheme('ocean').toSnapshot();
    const runtime = new ThemeRuntime({ contract: backdropContract, imageUrl: iconUrl, logger: new MemoryLogger() });
    const loaded = runtime.loadSnapshot('ocean', JSON.stringify(snapshot));
    expect(loaded.errors).toEqual([]);
    expect(runtime.getTheme('ocean').toCss()).toBe(engine.getTheme('ocean').toCss());
    expect(runtime.getToken('ocean', 'backdrop.image').name).toBe('theme-ocean-backdrop');
  });

  test('snapshots with forged image owners are refused', async () => {
    const engine = createBackdropEngine();
    await engine.load('ocean', oceanBackdrop, { images: 'installed' });
    const snapshot = JSON.parse(JSON.stringify(engine.getTheme('ocean').toSnapshot())) as { variants: { tokens: [string, unknown][] }[] };
    for (const owner of ['../x', 'Ocean', 'a/b', '']) {
      const forged = structuredClone(snapshot);
      const entry = forged.variants[0]?.tokens.find(([path]) => path === 'backdrop.image');
      if (entry !== undefined) {
        entry[1] = { slot: 'backdrop', owner };
      }
      const runtime = new ThemeRuntime({ contract: backdropContract, imageUrl: iconUrl, logger: new MemoryLogger() });
      expect(runtime.loadSnapshot('ocean', forged).ok, owner).toBe(false);
    }
  });

  test('the fallback theme has neutral values for the new kinds', () => {
    const engine = createBackdropEngine();
    const css = engine.getTheme('missing').toCss();
    expect(css).toContain('--backdrop-image: none;');
    expect(css).toContain('--backdrop-layers: linear-gradient(180deg, rgb(255 255 255) 0%, rgb(255 255 255) 100%);');
  });
});

describe('contract checks for the new kinds', () => {
  const color = token.color();
  test('gradient links must point to the right kinds', () => {
    expect(() => defineContract({ g: token.gradient({ shape: 's', angle: 'a' }), s: token.id(['linear']), a: color })).toThrow(ThemeConfigError);
    expect(() => defineContract({ g: token.gradient({ shape: 's', angle: 'a' }), s: token.id(['conic']), a: token.angle() })).toThrow(ThemeConfigError);
    expect(() => defineContract({ g: token.gradient({ shape: 'x', angle: 'a' }), a: token.angle() })).toThrow(ThemeConfigError);
    expect(() => defineContract({ g: token.gradient({ shape: 's', angle: 'a' }), s: token.id(['radial']), a: token.angle() })).not.toThrow();
  });

  test('the backdrop option is checked', () => {
    const specs = { img: token.image('backdrop'), icon: token.image('icon'), lay: token.id(['tile', 'cover']), size: token.dimension(), c: color };
    expect(() => defineContract(specs, { backdrop: { image: 'img' } })).toThrow(/layout is required/);
    expect(() => defineContract(specs, { backdrop: { image: 'icon', layout: 'lay' } })).toThrow(ThemeConfigError);
    expect(() => defineContract(specs, { backdrop: {} })).toThrow(ThemeConfigError);
    expect(() => defineContract({ ...specs, bad: token.id(['tile', 'stretch']) }, { backdrop: { image: 'img', layout: 'bad' } })).toThrow(ThemeConfigError);
    expect(() => defineContract({ ...specs, 'backdrop.layers': color }, { backdrop: { image: 'img', layout: 'lay' } })).toThrow(/--backdrop-layers/);
    expect(() => defineContract(specs, { backdrop: { image: 'img', layout: 'lay', tileSize: 'size' } })).not.toThrow();
  });

  test('contrast pairs accept gradient backgrounds, and "under" names color tokens only', () => {
    const specs = { fg: color, bg: color, g: token.gradient({ shape: 's', angle: 'a' }), s: token.id(['linear']), a: token.angle() };
    expect(() => defineContract(specs, { contrastPairs: [{ foreground: 'fg', background: 'g', under: 'bg' }] })).not.toThrow();
    expect(() => defineContract(specs, { contrastPairs: [{ foreground: 'fg', background: 'bg', under: ['bg', 'fg'] }] })).not.toThrow();
    expect(() => defineContract(specs, { contrastPairs: [{ foreground: 'fg', background: 'bg', under: 'g' as never }] })).toThrow(ThemeConfigError);
    expect(() => defineContract(specs, { contrastPairs: [{ foreground: 'fg', background: 'bg', under: ['bg', 'bg'] }] })).toThrow(ThemeConfigError);
  });

  test('image tokens need a known slot', () => {
    expect(() => defineContract({ img: { kind: 'image', slot: 'logo' } as unknown as ReturnType<typeof token.image> })).toThrow(ThemeConfigError);
  });
});
