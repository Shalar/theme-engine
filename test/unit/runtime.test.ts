import { describe, expect, test } from 'vitest';
import ocean from '../fixtures/ocean.json' with { type: 'json' };
import sunset from '../fixtures/sunset.json' with { type: 'json' };
import { ThemeRuntime } from '../../src/runtime.js';
import { defineContract, ThemeEngine, token, type ThemeSnapshot } from '../../src/index.js';
import { contract, createEngine, MemoryLogger, type AppTokens } from '../helpers/contract.js';

async function snapshotOf(name: string, source: unknown): Promise<ThemeSnapshot> {
  const engine = createEngine();
  const result = await engine.load(name, source);
  if (!result.ok) {
    throw new Error(JSON.stringify(result.errors));
  }
  return result.theme.toSnapshot();
}

function runtime(): ThemeRuntime<AppTokens> {
  return new ThemeRuntime({ contract, logger: new MemoryLogger() });
}

type Mutable = Record<string, unknown> & { variants: { input: Record<string, string>; tokens: [string, unknown][] }[] };

describe('snapshots and the runtime', () => {
  test('a snapshot survives JSON and gives identical lookups and CSS', async () => {
    const engine = createEngine();
    await engine.load('ocean', ocean);
    const original = engine.getTheme('ocean');
    const wire = JSON.stringify(original.toSnapshot());
    const client = runtime();
    const result = client.loadSnapshot('ocean', wire);
    expect(result.ok).toBe(true);
    const loaded = client.getTheme('ocean');
    expect(loaded.toCss()).toBe(original.toCss());
    expect(loaded.variants).toEqual(original.variants);
    expect(loaded.modifiers).toEqual(original.modifiers);
    expect(client.getToken('ocean', 'color.primary', { mode: 'dark' }).toHex()).toBe('#66b3ff');
    expect(client.getTokens('ocean', ['brand.logo', 'radius.card'])['radius.card'].toCss()).toBe('8px');
    expect(loaded.toSnapshot()).toEqual(original.toSnapshot());
  });

  test('every token kind round-trips', async () => {
    const snapshot = await snapshotOf('sunset', sunset);
    const client = runtime();
    expect(client.loadSnapshot('sunset', snapshot).ok).toBe(true);
    const engine = createEngine();
    await engine.load('sunset', sunset);
    expect(client.getTheme('sunset').toCss()).toBe(engine.getTheme('sunset').toCss());
  });

  test('the runtime has the same lookup behaviour: fallback, names, protection', async () => {
    const logger = new MemoryLogger();
    const client = new ThemeRuntime({ contract, defaultTheme: 'ocean', logger });
    expect(client.getToken('missing', 'brand.logo')).toBe('wave');
    expect(logger.messages).toHaveLength(1);
    client.loadSnapshot('ocean', await snapshotOf('ocean', ocean), { protected: true });
    expect(client.names()).toEqual(['ocean']);
    expect(client.getTheme('missing').name).toBe('ocean');
    expect(client.unload('ocean')).toBe(false);
    expect(client.loadSnapshot('ocean', await snapshotOf('ocean', ocean)).errors[0]?.code).toBe('protected-theme');
  });

  test.each([
    ['not a snapshot', (): unknown => ({ hello: 'world' }), 'invalid-snapshot'],
    ['wrong version', (s: Mutable): unknown => ({ ...s, version: 2 }), 'invalid-snapshot'],
    ['a dropped variant', (s: Mutable): unknown => ({ ...s, variants: s.variants.slice(1) }), 'invalid-snapshot'],
    ['a tampered variant input', (s: Mutable): unknown => ({ ...s, variants: s.variants.map((v) => ({ ...v, input: { mode: 'neon' } })) }), 'invalid-snapshot'],
    ['an undeclared token', (s: Mutable): unknown => ({ ...s, variants: s.variants.map((v) => ({ ...v, tokens: [...v.tokens, ['layout.display', 'none']] })) }), 'undeclared-token'],
    ['a missing token', (s: Mutable): unknown => ({ ...s, variants: s.variants.map((v) => ({ ...v, tokens: v.tokens.slice(1) })) }), 'missing-token'],
    ['a raw CSS value', (s: Mutable): unknown => ({ ...s, variants: s.variants.map((v) => ({ ...v, tokens: v.tokens.map(([p, x]) => [p, p === 'color.primary' ? 'red;}body{x:y' : x]) })) }), 'unsafe-value'],
    ['an invalid value', (s: Mutable): unknown => ({ ...s, variants: s.variants.map((v) => ({ ...v, tokens: v.tokens.map(([p, x]) => [p, p === 'radius.card' ? { value: 8, unit: 'vw' } : x]) })) }), 'invalid-value'],
    ['a logo outside the list', (s: Mutable): unknown => ({ ...s, variants: s.variants.map((v) => ({ ...v, tokens: v.tokens.map(([p, x]) => [p, p === 'brand.logo' ? 'moon' : x]) })) }), 'invalid-value'],
    ['a hostile modifier name', (s: Mutable): unknown => ({ ...s, modifiers: [{ name: 'x"]{}', contexts: ['a'], defaultContext: 'a' }] }), 'unsafe-value'],
    ['a reserved modifier name', (s: Mutable): unknown => ({ ...s, modifiers: [{ name: 'theme', contexts: ['a'], defaultContext: 'a' }] }), 'invalid-snapshot'],
  ])('rejects %s', async (_label, mutate, code) => {
    const snapshot = structuredClone(await snapshotOf('ocean', ocean)) as unknown as Mutable;
    const result = runtime().loadSnapshot('ocean', mutate(snapshot));
    expect(result.ok).toBe(false);
    expect(result.errors.map((error) => error.code)).toContain(code);
  });

  test('applies the safety pre-scan to snapshots', () => {
    const client = runtime();
    expect(client.loadSnapshot('x', JSON.parse('{"__proto__": {}}') as unknown).errors[0]?.code).toBe('forbidden-key');
    expect(client.loadSnapshot('x', '{ nope').errors[0]?.code).toBe('invalid-json');
    expect(client.loadSnapshot('x', 'x'.repeat(300_000)).errors[0]?.code).toBe('too-large');
    expect(client.loadSnapshot('"><b>', {}).errors[0]?.code).toBe('invalid-theme-name');
  });

  test('a snapshot from a different contract is rejected', async () => {
    const other = defineContract({ 'color.only': token.color() });
    const engine = new ThemeEngine({ contract: other, logger: new MemoryLogger() });
    const result = await engine.load('tiny', { color: { only: { $type: 'color', $value: { colorSpace: 'srgb', components: [0, 0, 0] } } } });
    const snapshot = result.ok ? result.theme.toSnapshot() : undefined;
    const loaded = runtime().loadSnapshot('tiny', snapshot);
    expect(loaded.ok).toBe(false);
    expect(loaded.errors.map((error) => error.code)).toEqual(expect.arrayContaining(['undeclared-token', 'missing-token']));
  });
});

describe('color-scheme', () => {
  const schemeContract = defineContract(
    { 'color.text': token.color(), scheme: token.id(['light', 'dark']) },
    { colorScheme: 'scheme' },
  );
  const doc = {
    version: '2025.10',
    resolutionOrder: [
      { type: 'set', name: 'base', sources: [{ color: { text: { $type: 'color', $value: { colorSpace: 'srgb', components: [0, 0, 0] } } }, scheme: { $type: 'string', $value: 'light' } }] },
      { type: 'modifier', name: 'mode', contexts: { light: [], dark: [{ scheme: { $value: 'dark' } }] } },
    ],
  };

  test('toCss writes color-scheme from the declared ID token', async () => {
    const engine = new ThemeEngine({ contract: schemeContract, logger: new MemoryLogger() });
    await engine.load('s', doc);
    const css = engine.getTheme('s').toCss();
    expect(css).toContain('[data-theme="s"][data-mode="dark"] {\n  color-scheme: dark;\n');
    expect(css).toContain('[data-theme="s"] {\n  color-scheme: light;\n');
    expect(css).not.toContain('--scheme');
  });

  test('the token must be an ID token of light, dark or normal', () => {
    expect(() => defineContract({ scheme: token.id(['light', 'sepia']) }, { colorScheme: 'scheme' })).toThrow('light, dark or normal');
    expect(() => defineContract({ scheme: token.color() }, { colorScheme: 'scheme' as never })).toThrow('light, dark or normal');
  });
});

describe('Theme construction', () => {
  test('apps cannot construct a Theme directly', async () => {
    const engine = createEngine();
    await engine.load('sunset', sunset);
    const ThemeClass = engine.getTheme('sunset').constructor as new (...args: unknown[]) => unknown;
    expect(() => new ThemeClass(Symbol('Theme'), {})).toThrow(TypeError);
  });
});
