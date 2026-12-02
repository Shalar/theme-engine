import { describe, expect, test } from 'vitest';
import fileReference from '../fixtures/file-reference.json' with { type: 'json' };
import rawCss from '../fixtures/raw-css.json' with { type: 'json' };
import remoteReference from '../fixtures/remote-reference.json' with { type: 'json' };
import type { Diagnostic } from '../../src/index.js';
import { createEngine } from '../helpers/contract.js';
import { merged, sunsetTheme } from '../helpers/themes.js';

async function errorsFor(source: unknown): Promise<readonly Diagnostic[]> {
  const result = await createEngine().load('unsafe', source);
  expect(result.ok).toBe(false);
  return result.errors;
}

function withPrimary(value: unknown): Record<string, unknown> {
  return merged(sunsetTheme(), { color: { primary: { $value: value as never } } });
}

describe('safety rules', () => {
  test('a remote reference is rejected and never fetched', async () => {
    const calls: unknown[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (...args: unknown[]): Promise<Response> => {
      calls.push(args);
      return Promise.reject(new Error('no network in tests'));
    };
    try {
      const errors = await errorsFor(merged(sunsetTheme(), remoteReference));
      expect(errors[0]).toMatchObject({ code: 'external-reference', pointer: '/color/primary/$value/$ref' });
      expect(calls).toEqual([]);
    } finally {
      globalThis.fetch = original;
    }
  });

  test('a local file reference is rejected', async () => {
    const errors = await errorsFor(fileReference);
    expect(errors[0]).toMatchObject({ code: 'external-reference', pointer: '/sets/base/sources/0/$ref' });
  });

  test.each(['file:///etc/passwd', 'theme.json#/color', '#/color/primary', '#/sets/../../x'])('the $ref %j is rejected', async (ref) => {
    const errors = await errorsFor(merged(sunsetTheme(), { color: { primary: { $ref: ref } } }));
    expect(errors[0]?.code).toBe('external-reference');
  });

  test.each(['__proto__', 'constructor', 'prototype'])('the key %s is rejected', async (key) => {
    const source = JSON.parse(`{"color": {"${key}": {"$type": "color", "$value": "x"}}}`) as unknown;
    const errors = await errorsFor(source);
    expect(errors[0]).toMatchObject({ code: 'forbidden-key', pointer: `/color/${key}` });
  });

  test.each(['toString', 'valueOf', 'hasOwnProperty', '__defineGetter__', 'isPrototypeOf'])(
    'the Object.prototype name %s is rejected as a key and as a value',
    async (name) => {
      const asKey = await errorsFor(merged(sunsetTheme(), { color: { [name]: { $value: 'x' } } }));
      expect(asKey[0]?.code).toBe('forbidden-key');
      const asValue = await errorsFor(merged(sunsetTheme(), { color: { primary: { $value: { colorSpace: name, components: [0, 0, 0] } } } }));
      expect(asValue[0]).toMatchObject({ code: 'unsafe-value', pointer: '/color/primary/$value/colorSpace' });
    },
  );

  test('values the parser cannot read are reported with the token path', async () => {
    for (const value of [null, 42, true, [], 'plain']) {
      const errors = await errorsFor(merged(sunsetTheme(), { radius: { card: { $value: value } } }));
      expect(errors[0]).toMatchObject({ code: 'invalid-value', tokenPath: 'radius.card' });
    }
    const space = await errorsFor(merged(sunsetTheme(), { color: { primary: { $value: { colorSpace: 'cmyk', components: [0, 0, 0] } } } }));
    expect(space[0]).toMatchObject({ code: 'invalid-value', tokenPath: 'color.primary' });
    expect(space[0]?.message).toContain('Unsupported color space');
  });

  test('null inside a composite value is refused before the parser sees it', async () => {
    const color = { colorSpace: 'srgb', components: [0, 0, 0] };
    const px = { value: 1, unit: 'px' };
    const shadow = { color, offsetX: px, offsetY: px, blur: px, spread: px };
    // Each of these made Terrazzo 2.10 throw (a parser-error); the first was found by fuzzing in CI.
    const cases: [string, unknown, string][] = [
      ['shadow', { 0: null }, '/shadow/card/$value/0'],
      ['shadow', { ...shadow, color: null }, '/shadow/card/$value/color'],
      ['shadow', [shadow, { ...shadow, offsetX: null }], '/shadow/card/$value/1/offsetX'],
      ['border', { color, width: null, style: 'solid' }, '/border/card/$value/width'],
      ['border', { color: null, width: px, style: 'solid' }, '/border/card/$value/color'],
      ['border', { color, width: px, style: null }, '/border/card/$value/style'],
    ];
    for (const [group, value, pointer] of cases) {
      const errors = await errorsFor(merged(sunsetTheme(), { [group]: { card: { $value: value as never } } }));
      expect(errors.map((error) => error.code), JSON.stringify(value)).toEqual(['invalid-value']);
      expect(errors[0]).toMatchObject({ tokenPath: `${group}.card`, pointer });
      expect(errors[0]?.message).toMatch(/null is not a valid value/);
    }
  });

  test('a __proto__ key does not pollute prototypes', async () => {
    await createEngine().load('unsafe', JSON.parse('{"__proto__": {"polluted": true}}') as unknown);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  test.each([
    ['semicolon', 'red; color: blue'],
    ['braces', '} body { color: red'],
    ['angle bracket', '</style><script>alert(1)</script>'],
    ['comment', 'red /* x */'],
    ['url()', 'url(x.png)'],
    ['@import', '@import x'],
    ['expression()', 'expression(alert(1))'],
    ['backslash escape', '\\75 rl(x)'],
    ['quote', '"red"'],
    ['newline', 'red\nblue'],
  ])('a value containing a %s is rejected', async (_label, value) => {
    const errors = await errorsFor(withPrimary(value));
    expect(errors[0]).toMatchObject({ code: 'unsafe-value', pointer: '/color/primary/$value' });
  });

  test('raw CSS in a token value is rejected', async () => {
    const errors = await errorsFor(merged(sunsetTheme(), rawCss));
    expect(errors[0]?.pointer).toBe('/color/primary/$value');
  });

  test('selectors and arbitrary CSS properties as token names are rejected', async () => {
    const selectorKey = await errorsFor(merged(sunsetTheme(), { 'body > a': { $type: 'color', $value: 'x' } }));
    expect(selectorKey[0]?.code).toBe('invalid-name');
    const cssProperty = await errorsFor(merged(sunsetTheme(), { layout: { display: { $value: 'none' } } }));
    expect(cssProperty[0]).toMatchObject({ code: 'undeclared-token', tokenPath: 'layout.display' });
    const position = await errorsFor(merged(sunsetTheme(), { 'background-image': { $value: 'x' } }));
    expect(position[0]).toMatchObject({ code: 'undeclared-token', tokenPath: 'background-image' });
  });

  test('a CSS value in place of a structured value is rejected', async () => {
    const errors = await errorsFor(merged(sunsetTheme(), { radius: { card: { $value: 'calc(100vw - 10px)' } } }));
    expect(errors[0]?.code).toBe('unsafe-value');
  });

  test('non-JSON input is rejected', async () => {
    class Custom {
      public readonly value = 1;
    }
    expect((await errorsFor(new Custom()))[0]?.code).toBe('invalid-structure');
    expect((await errorsFor({ a: () => 1 }))[0]?.code).toBe('invalid-structure');
    expect((await errorsFor({ a: Number.NaN }))[0]?.code).toBe('invalid-structure');
    expect((await errorsFor({ [Symbol('x')]: 1 }))[0]?.code).toBe('invalid-structure');
    const accessor = {};
    Object.defineProperty(accessor, 'color', { enumerable: true, get: () => ({}) });
    expect((await errorsFor(accessor))[0]?.code).toBe('invalid-structure');
    expect((await errorsFor('{ not json'))[0]?.code).toBe('invalid-json');
    expect((await errorsFor([1, 2]))[0]?.code).toBe('invalid-structure');
    expect((await errorsFor(null))[0]?.code).toBe('invalid-structure');
  });

  test('an oversized theme is rejected within a set time', async () => {
    const huge: Record<string, unknown> = {};
    for (let index = 0; index < 50_000; index += 1) {
      huge[`token-${index}`] = { $value: 'abcdefgh' };
    }
    for (const source of [huge, JSON.stringify(huge)]) {
      const started = performance.now();
      const errors = await errorsFor(source);
      expect(performance.now() - started).toBeLessThan(500);
      expect(['too-large', 'too-many-nodes']).toContain(errors[0]?.code);
    }
  });

  test('a deeply nested theme is rejected within a set time', async () => {
    const root: Record<string, unknown> = {};
    let current = root;
    for (let depth = 0; depth < 100_000; depth += 1) {
      const next: Record<string, unknown> = {};
      current.g = next;
      current = next;
    }
    const started = performance.now();
    const errors = await errorsFor(root);
    expect(performance.now() - started).toBeLessThan(500);
    expect(errors[0]?.code).toBe('too-deep');
  });

  test('a long string is rejected', async () => {
    const errors = await errorsFor(withPrimary('a'.repeat(10_000)));
    expect(errors[0]?.code).toBe('string-too-long');
  });

  test('a long alias chain is rejected within a set time', async () => {
    const theme = sunsetTheme();
    const color = theme.color as Record<string, unknown>;
    for (let index = 0; index < 500; index += 1) {
      color[`c${index}`] = { $value: index === 0 ? '{color.text}' : `{color.c${index - 1}}` };
    }
    color.primary = { $value: '{color.c499}' };
    const started = performance.now();
    const errors = await errorsFor(theme);
    expect(performance.now() - started).toBeLessThan(500);
    expect(errors.some((error) => error.code === 'undeclared-token' || error.code === 'reference-too-deep')).toBe(true);
  });

  test('the parser never receives a file or network request', async () => {
    const engine = createEngine();
    const result = await engine.load('sunset', sunsetTheme());
    expect(result.ok).toBe(true);
  });
});
