import { describe, expect, test } from 'vitest';
import { defineContract, ThemeConfigError, ThemeEngine, token, UnknownTokenError } from '../../src/index.js';
import { createEngine, MemoryLogger } from '../helpers/contract.js';
import { merged, srgb, sunsetTheme } from '../helpers/themes.js';

describe('contract enforcement', () => {
  test('a theme missing a contract token fails with a diagnostic listing it', async () => {
    const theme = sunsetTheme();
    delete (theme.radius as Record<string, unknown>).button;
    delete (theme.brand as Record<string, unknown>).logo;
    const result = await createEngine().load('partial', theme);
    expect(result.ok).toBe(false);
    expect(result.errors.filter((error) => error.code === 'missing-token').map((error) => error.tokenPath)).toEqual([
      'brand.logo',
      'radius.button',
    ]);
  });

  test('a token with the wrong type fails with a diagnostic naming it', async () => {
    const result = await createEngine().load(
      'wrong',
      merged(sunsetTheme(), { radius: { card: { $type: 'color', $value: srgb(0, 0, 0) } } }),
    );
    expect(result.errors).toEqual([
      expect.objectContaining({ code: 'type-mismatch', tokenPath: 'radius.card', pointer: '/radius/card/$value' }),
    ]);
  });

  test('a token not declared in the contract is rejected with a diagnostic naming it', async () => {
    const result = await createEngine().load('extra', merged(sunsetTheme(), { color: { link: { $value: srgb(0, 0, 1) } } }));
    expect(result.errors).toEqual([expect.objectContaining({ code: 'undeclared-token', tokenPath: 'color.link' })]);
  });

  test.each([
    ['color.primary', { color: { primary: { $value: 'banana' } } }],
    ['color.primary', { color: { primary: { $value: { colorSpace: 'srgb', components: [2, 0, 0] } } } }],
    ['color.primary', { color: { primary: { $value: { colorSpace: 'cmyk', components: [0, 0, 0] } } } }],
    ['radius.card', { radius: { card: { $value: { value: '8', unit: 'px' } } } }],
    ['radius.card', { radius: { card: { $value: { value: 8, unit: 'vw' } } } }],
    ['radius.card', { radius: { card: { $value: { value: 1e9, unit: 'px' } } } }],
    ['shadow.card', { shadow: { card: { $value: { color: srgb(0, 0, 0) } } } }],
    ['border.card', { border: { card: { $value: { color: srgb(0, 0, 0), width: { value: 1, unit: 'px' }, style: 'wavy' } } } }],
    ['border.card', { border: { card: { $value: { color: srgb(0, 0, 0), width: { value: -1, unit: 'px' }, style: 'solid' } } } }],
  ])('malformed value for %s gives a diagnostic with the token path', async (path, patch) => {
    const result = await createEngine().load('bad', merged(sunsetTheme(), patch));
    expect(result.ok).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
    for (const error of result.errors) {
      expect(error.tokenPath).toBe(path);
      expect(error.code).toBe('invalid-value');
      expect(error.message).toContain(path);
    }
  });

  test('a logo ID outside the declared list is rejected', async () => {
    const result = await createEngine().load('logo', merged(sunsetTheme(), { brand: { logo: { $value: 'moon' } } }));
    expect(result.errors).toEqual([expect.objectContaining({ code: 'unknown-id', tokenPath: 'brand.logo' })]);
    expect(result.errors[0]?.message).toContain('wave, sun, leaf');
  });

  test.each(['https://cdn.example.com/logo.svg', '/assets/logo.png', './logo.svg', '../logo.svg', 'data:image/svg+xml,abc', 'file:logo'])(
    'a logo given as a URL or path (%s) is rejected',
    async (logo) => {
      const result = await createEngine().load('logo', merged(sunsetTheme(), { brand: { logo: { $value: logo } } }));
      expect(result.ok).toBe(false);
      expect(result.errors[0]?.code).toBe('external-reference');
    },
  );

  test('unsupported DTCG features are reported instead of ignored', async () => {
    const result = await createEngine().load('extends', merged(sunsetTheme(), { color: { $extends: '{radius}' } }));
    expect(result.errors[0]).toMatchObject({ code: 'unsupported-property', pointer: '/color/$extends' });
  });

  test('descriptions and extensions are allowed and ignored', async () => {
    const result = await createEngine().load(
      'documented',
      merged(sunsetTheme(), {
        $description: 'Warm theme; uses "Sunset" palette (v2)',
        color: { primary: { $description: 'Buttons & links', $extensions: { 'com.example': { note: 'x' } } } },
      }),
    );
    expect(result.ok).toBe(true);
  });

  test('typography is available when the contract declares it', async () => {
    const typographyContract = defineContract({ 'type.body': token.typography() });
    const engine = new ThemeEngine({ contract: typographyContract, logger: new MemoryLogger() });
    const body = {
      $type: 'typography',
      $value: {
        fontFamily: ['Inter', 'sans-serif'],
        fontSize: { value: 1, unit: 'rem' },
        fontWeight: 600,
        lineHeight: 1.4,
        letterSpacing: { value: 0.01, unit: 'em' },
      },
    };
    const result = await engine.load('typo', { type: { body } });
    expect(result.ok).toBe(true);
    const value = engine.getToken('typo', 'type.body');
    expect(value.toCss()).toBe('600 1rem/1.4 "Inter", sans-serif');
    expect(engine.getTheme('typo').toCss()).toContain('--type-body-letter-spacing: 0.01em;');
    const unsafe = await engine.load('typo2', { type: { body: { ...body, $value: { ...body.$value, fontFamily: ['Inter"; x'] } } } });
    expect(unsafe.ok).toBe(false);
  });

  test('getToken with a path outside the contract throws UnknownTokenError for untyped callers', async () => {
    const engine = createEngine();
    await engine.load('sunset', sunsetTheme());
    const untyped = engine as unknown as { getToken(name: string, path: string): unknown };
    expect(() => untyped.getToken('sunset', 'color.nope')).toThrow(UnknownTokenError);
  });
});

describe('contract definition', () => {
  test.each([
    [{}, 'at least one token'],
    [{ 'Color.Primary': token.color() }, 'Invalid token path'],
    [{ 'color..primary': token.color() }, 'Invalid token path'],
    [{ 'color.primary': token.color(), 'color.primary.dark': token.color() }, 'cannot also be a group'],
    [{ 'a-b.c': token.color(), 'a.b-c': token.color() }, 'same CSS variable name'],
    [{ logo: token.id(['ok', 'not ok']) }, 'must use letters'],
  ])('rejects an invalid contract (%#)', (specs, message) => {
    expect(() => defineContract(specs)).toThrow(ThemeConfigError);
    expect(() => defineContract(specs)).toThrow(message);
  });

  test('contrast pairs must be colors and ratios must be sensible', () => {
    const specs = { 'color.text': token.color(), 'radius.card': token.dimension() };
    expect(() => defineContract(specs, { contrastPairs: [{ foreground: 'color.text', background: 'radius.card' as 'color.text' }] })).toThrow(
      ThemeConfigError,
    );
    expect(() => defineContract(specs, { minContrast: 0.5 })).toThrow(ThemeConfigError);
  });

  test('engine options are validated', () => {
    const contract = defineContract({ 'color.text': token.color() });
    expect(() => new ThemeEngine({ contract, cssPrefix: 'Bad Prefix' })).toThrow(ThemeConfigError);
    expect(() => new ThemeEngine({ contract, defaultTheme: '"]' })).toThrow(ThemeConfigError);
    expect(() => new ThemeEngine({ contract, limits: { maxDepth: 0 } })).toThrow(ThemeConfigError);
  });
});
