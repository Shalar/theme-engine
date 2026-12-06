import { describe, expect, test } from 'vitest';
import {
  defineContract,
  NumberValue,
  PositionValue,
  ThemeConfigError,
  ThemeEngine,
  ThemeRuntime,
  themeImageNames,
  token,
  type ContractTokens,
} from '../../src/index.js';
import { readThemeBundle } from '../../src/bundle.js';
import { iconUrl } from '../helpers/backdrop.js';
import { MemoryLogger } from '../helpers/contract.js';
import { srgb } from '../helpers/themes.js';
import { pngHeader, writeZip } from '../helpers/zip.js';

// A contract with the new kinds: a number, a CSS-visible ID, a backdrop focal point and a narrow backdrop.
const contract = defineContract(
  {
    'color.text': token.color(),
    'color.surface': token.color(),
    'card.opacity': token.number({ min: 0.6, max: 1 }),
    'card.style': token.id(['solid', 'glass'], { css: true }),
    'brand.logo': token.id(['round', 'square']),
    'backdrop.image': token.image('backdrop'),
    'backdrop.narrow': token.image('backdrop-narrow'),
    'backdrop.layout': token.id(['tile', 'cover', 'contain']),
    'backdrop.focus': token.position(),
  },
  {
    contrastPairs: [{ foreground: 'color.text', background: 'color.surface' }],
    backdrop: { image: 'backdrop.image', layout: 'backdrop.layout', focus: 'backdrop.focus', narrowImage: 'backdrop.narrow', narrowWidth: 600 },
  },
);
type Tokens = ContractTokens<typeof contract>;

function theme(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    color: { $type: 'color', text: { $value: srgb(0.1, 0.1, 0.1) }, surface: { $value: srgb(1, 1, 1) } },
    card: { opacity: { $type: 'number', $value: 0.85 }, style: { $type: 'string', $value: 'glass' } },
    brand: { logo: { $type: 'string', $value: 'round' } },
    backdrop: {
      image: { $type: 'string', $value: 'backdrop' },
      narrow: { $type: 'string', $value: 'backdrop-narrow' },
      layout: { $type: 'string', $value: 'cover' },
      focus: { $type: 'string', $value: '70% 30%' },
    },
    ...overrides,
  };
}

const engine = (): ThemeEngine<Tokens> => new ThemeEngine({ contract, logger: new MemoryLogger(), imageUrl: iconUrl });

describe('number, position and CSS-visible ID tokens', () => {
  test('load as typed values and write CSS; an ID only when declared with css', async () => {
    const loaded = await engine().load('lake', theme(), { images: 'installed' });
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.theme.get('card.opacity')).toEqual(new NumberValue(0.85));
    expect(loaded.theme.get('backdrop.focus')).toEqual(new PositionValue(70, 30));
    const css = loaded.theme.toCss();
    expect(css).toContain('--card-opacity: 0.85;');
    expect(css).toContain('--card-style: glass;');
    expect(css).not.toContain('--brand-logo');
    expect(css).toContain('--backdrop-focus: 70% 30%;');
  });

  test('refuse values outside their range or form', async () => {
    for (const [field, value] of [['opacity', 0.4], ['opacity', '0.8'], ['opacity', 2]] as const) {
      const bad = theme({ card: { opacity: { $type: 'number', $value: value }, style: { $type: 'string', $value: 'glass' } } });
      expect((await engine().load('lake', bad, { images: 'installed' })).ok, `${field} ${String(value)}`).toBe(false);
    }
    for (const focus of ['70%', '70% 130%', 'center', '70 30', '50%  50%', '-5% 10%']) {
      const bad = theme({ backdrop: { ...(theme().backdrop as object), focus: { $type: 'string', $value: focus } } });
      expect((await engine().load('lake', bad, { images: 'installed' })).ok, focus).toBe(false);
    }
  });

  test('the contract refuses a number token without a sensible range', () => {
    expect(() => defineContract({ n: token.number({ min: 1, max: 1 }) })).toThrow(ThemeConfigError);
    expect(() => defineContract({ n: token.number({ min: 0, max: Infinity }) })).toThrow(ThemeConfigError);
  });

  test('survive a snapshot into the browser runtime unchanged', async () => {
    const server = engine();
    await server.load('lake', theme(), { images: 'installed' });
    const runtime = new ThemeRuntime({ contract, imageUrl: iconUrl, logger: new MemoryLogger() });
    expect(runtime.loadSnapshot('lake', JSON.stringify(server.getTheme('lake').toSnapshot())).errors).toEqual([]);
    expect(runtime.getTheme('lake').toCss()).toBe(server.getTheme('lake').toCss());
  });
});

describe('backdrop focus and narrow backdrops', () => {
  test('cover keeps the focal point in view, and the narrow backdrop replaces the backdrop below narrowWidth', async () => {
    const loaded = await engine().load('lake', theme(), { images: 'installed' });
    if (!loaded.ok) throw new Error('did not load');
    const css = loaded.theme.toCss();
    expect(css).toContain('--backdrop-layers: url("/api/icons/custom/theme-lake-backdrop");');
    expect(css).toContain('--backdrop-position: 70% 30%;');
    expect(css).toContain('@media (max-width: 600px) {\n[data-theme="lake"] {\n  --backdrop-layers: url("/api/icons/custom/theme-lake-backdrop-narrow");');
  });

  test('a theme without a narrow backdrop writes no media query, and an unset focus centres the image', async () => {
    const plain = theme({ backdrop: { image: { $type: 'string', $value: 'backdrop' }, narrow: { $type: 'string', $value: 'none' }, layout: { $type: 'string', $value: 'cover' }, focus: { $type: 'string', $value: '50% 50%' } } });
    const loaded = await engine().load('lake', plain, { images: 'installed' });
    if (!loaded.ok) throw new Error('did not load');
    expect(loaded.theme.toCss()).not.toContain('@media');
    expect(loaded.theme.toCss()).toContain('--backdrop-position: 50% 50%;');
  });

  test('narrow backdrops come in bundles (plain and per mode) and are named like the other images', async () => {
    const png = pngHeader(400, 800);
    const bundle = writeZip([
      { name: 'theme.json', data: new TextEncoder().encode(JSON.stringify(theme())) },
      { name: 'backdrop.png', data: pngHeader(1600, 1000) },
      { name: 'backdrop-narrow.png', data: png },
    ]);
    const read = readThemeBundle(bundle);
    expect(read.ok, JSON.stringify(read.errors)).toBe(true);
    if (!read.ok) return;
    const loaded = await engine().load('lake', read.theme, { images: read.images });
    expect(loaded.ok).toBe(true);
    expect(loaded.ok ? loaded.images.map((image) => image.name).sort() : []).toEqual(['theme-lake-backdrop', 'theme-lake-backdrop-narrow']);
    expect(themeImageNames('lake')).toContain('theme-lake-backdrop-narrow-dark');
  });

  test('the contract checks the narrow options', () => {
    const specs = { img: token.image('backdrop'), narrow: token.image('backdrop-narrow'), icon: token.image('icon'), layout: token.id(['cover']), focus: token.position() };
    expect(() => defineContract(specs, { backdrop: { image: 'img', layout: 'layout', narrowImage: 'icon' } })).toThrow(ThemeConfigError);
    expect(() => defineContract(specs, { backdrop: { image: 'img', layout: 'layout', narrowImage: 'narrow', narrowWidth: 100 } })).toThrow(ThemeConfigError);
    expect(() => defineContract(specs, { backdrop: { image: 'img', layout: 'layout', focus: 'layout' as never } })).toThrow(ThemeConfigError);
    expect(() => defineContract(specs, { backdrop: { image: 'img', layout: 'layout', narrowImage: 'narrow', focus: 'focus' } })).not.toThrow();
  });
});
