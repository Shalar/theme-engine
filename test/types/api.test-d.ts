import { describe, expectTypeOf, test } from 'vitest';
import { ThemeRuntime } from '../../src/runtime.js';
import {
  defineContract,
  ThemeEngine,
  token,
  type AngleValue,
  type BorderValue,
  type GradientValue,
  type ImageMode,
  type ImageValue,
  type ThemeImage,
  type ContractTokens,
  type ColorValue,
  type DimensionValue,
  type ShadowValue,
  Theme,
  type ThemeDependentResult,
  type ThemeSnapshot,
  type TypographyValue,
} from '../../src/index.js';

const contract = defineContract(
  {
    'color.primary': token.color(),
    'color.surface': token.color(),
    'radius.card': token.dimension(),
    'shadow.card': token.shadow(),
    'border.card': token.border(),
    'type.body': token.typography(),
    'brand.logo': token.id(['wave', 'sun']),
  },
  { contrastPairs: [{ foreground: 'color.primary', background: 'color.surface' }] },
);
const engine = new ThemeEngine({ contract, defaultTheme: 'ocean' });

describe('compile-time API', () => {
  test('lookups are typed by path', () => {
    expectTypeOf(engine.getToken('ocean', 'color.primary')).toEqualTypeOf<ColorValue>();
    expectTypeOf(engine.getToken('ocean', 'radius.card', { mode: 'dark' })).toEqualTypeOf<DimensionValue>();
    expectTypeOf(engine.getToken('ocean', 'shadow.card')).toEqualTypeOf<ShadowValue>();
    expectTypeOf(engine.getToken('ocean', 'border.card')).toEqualTypeOf<BorderValue>();
    expectTypeOf(engine.getToken('ocean', 'type.body')).toEqualTypeOf<TypographyValue>();
    expectTypeOf(engine.getToken('ocean', 'brand.logo')).toEqualTypeOf<'wave' | 'sun'>();
  });

  test('an unknown path fails to compile', () => {
    // @ts-expect-error -- 'color.nope' is not in the contract
    engine.getToken('ocean', 'color.nope');
    // @ts-expect-error -- unknown paths are rejected in lists too
    engine.getTokens('ocean', ['color.primary', 'color.nope']);
    // @ts-expect-error -- ID tokens have no CSS variable
    engine.getTheme('ocean').cssVar('brand.logo');
    // @ts-expect-error -- unknown path
    engine.getTheme('ocean').cssVar('nope');
  });

  test('list results are typed with exactly the requested paths', () => {
    const selection = engine.getTokens('ocean', ['color.primary', 'radius.card', 'brand.logo']);
    expectTypeOf(selection).toEqualTypeOf<{
      readonly 'color.primary': ColorValue;
      readonly 'radius.card': DimensionValue;
      readonly 'brand.logo': 'wave' | 'sun';
    }>();
    // @ts-expect-error -- not requested
    expectTypeOf(selection['shadow.card']).toBeUnknown();
  });

  test('themes and resolve are typed', () => {
    type AppTokens = ContractTokens<typeof contract>;
    expectTypeOf(engine.getTheme('ocean')).toEqualTypeOf<Theme<AppTokens>>();
    const tokens = engine.getTheme('ocean').resolve({ mode: 'dark' });
    expectTypeOf(tokens['color.surface']).toEqualTypeOf<ColorValue>();
    expectTypeOf(tokens).not.toBeAny();
    expectTypeOf(engine.getToken('ocean', 'color.primary')).not.toBeAny();
  });

  test('contrast pairs only accept color paths', () => {
    defineContract(
      { 'color.a': token.color(), 'radius.b': token.dimension() },
      // @ts-expect-error -- radius.b is not a color
      { contrastPairs: [{ foreground: 'color.a', background: 'radius.b' }] },
    );
  });

  test('load results narrow on ok', async () => {
    const result = await engine.load('ocean', {});
    if (result.ok) {
      expectTypeOf(result.theme.resolve()['brand.logo']).toEqualTypeOf<'wave' | 'sun'>();
    } else {
      expectTypeOf(result.errors[0]?.code).toEqualTypeOf<import('../../src/index.js').DiagnosticCode | undefined>();
    }
  });

  test('the runtime entry has the same typed lookups', () => {
    const client = new ThemeRuntime({ contract });
    expectTypeOf(client.getToken('ocean', 'color.primary')).toEqualTypeOf<ColorValue>();
    expectTypeOf(client.getToken('ocean', 'brand.logo')).toEqualTypeOf<'wave' | 'sun'>();
    // @ts-expect-error -- unknown path
    client.getToken('ocean', 'nope');
    const result = client.loadSnapshot('ocean', {});
    if (result.ok) {
      expectTypeOf(result.theme).toEqualTypeOf<Theme<ContractTokens<typeof contract>>>();
    }
    expectTypeOf(engine.getTheme('ocean').toSnapshot()).toEqualTypeOf<ThemeSnapshot>();
  });

  test('colorScheme only accepts ID token paths', () => {
    defineContract({ scheme: token.id(['light', 'dark']), 'color.a': token.color() }, { colorScheme: 'scheme' });
    // @ts-expect-error -- color.a is not an ID token
    defineContract({ scheme: token.id(['light', 'dark']), 'color.a': token.color() }, { colorScheme: 'color.a' });
  });

  test('install-time API types', async () => {
    expectTypeOf(engine.unload('x')).toEqualTypeOf<boolean>();
    expectTypeOf(engine.names()).toEqualTypeOf<readonly string[]>();
    const result = await engine.validate('ocean', {}, { contrast: 'reject', protected: true });
    if (result.ok) {
      expectTypeOf(result.dependents).toEqualTypeOf<readonly ThemeDependentResult[]>();
    }
    // @ts-expect-error -- not a policy
    void engine.load('x', {}, { contrast: 'ignore' });
  });

  test('Theme cannot be constructed without the private token', () => {
    // @ts-expect-error -- the constructor needs a token apps cannot obtain
    new Theme(Symbol('x'), {});
  });
});

describe('backdrop, gradient and image types', () => {
  test('new token kinds have typed values', async () => {
    const { backdropContract } = await import('../helpers/backdrop.js');
    const engine = new ThemeEngine({ contract: backdropContract });
    expectTypeOf(engine.getToken('x', 'backdrop.gradient')).toEqualTypeOf<GradientValue>();
    expectTypeOf(engine.getToken('x', 'backdrop.gradient-angle')).toEqualTypeOf<AngleValue>();
    expectTypeOf(engine.getToken('x', 'backdrop.image')).toEqualTypeOf<ImageValue>();
    expectTypeOf(engine.getToken('x', 'backdrop.image').mode).toEqualTypeOf<ImageMode | null>();
    expectTypeOf(engine.getToken('x', 'backdrop.layout')).toEqualTypeOf<'tile' | 'cover' | 'contain'>();
    const result = await engine.load('x', {}, { images: 'installed' });
    if (result.ok) {
      expectTypeOf(result.images).toEqualTypeOf<readonly ThemeImage[]>();
      expectTypeOf<ThemeImage['mode']>().toEqualTypeOf<'light' | 'dark' | null>();
      expectTypeOf(result.staleImages).toEqualTypeOf<readonly string[]>();
    }
    // @ts-expect-error -- images come from readThemeBundle
    void engine.load('x', {}, { images: [new Uint8Array()] });
  });

  test('backdrop and gradient contrast options only accept matching kinds', () => {
    const specs = {
      'c.text': token.color(),
      'c.bg': token.color(),
      g: token.gradient({ shape: 's', angle: 'a' }),
      s: token.id(['linear']),
      a: token.angle(),
      img: token.image('backdrop'),
      lay: token.id(['tile']),
      size: token.dimension(),
    } as const;
    defineContract(specs, {
      contrastPairs: [{ foreground: 'c.text', background: 'g', under: 'c.bg' }],
      backdrop: { image: 'img', layout: 'lay', tileSize: 'size', gradient: 'g' },
    });
    // @ts-expect-error -- a gradient cannot be a foreground
    defineContract(specs, { contrastPairs: [{ foreground: 'g', background: 'c.bg' }] });
    // @ts-expect-error -- tileSize must be a dimension token
    defineContract(specs, { backdrop: { image: 'img', layout: 'lay', tileSize: 'a' } });
    // @ts-expect-error -- gradient must be a gradient token
    defineContract(specs, { backdrop: { gradient: 'c.bg' } });
  });
});
