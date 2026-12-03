import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import ocean from '../fixtures/ocean.json' with { type: 'json' };
import sunset from '../fixtures/sunset.json' with { type: 'json' };
import { ThemeRuntime } from '../../src/runtime.js';
import type { Diagnostic } from '../../src/index.js';
import oceanBackdrop from '../fixtures/ocean-backdrop.json' with { type: 'json' };
import { backdropContract, createBackdropEngine, iconUrl } from '../helpers/backdrop.js';
import { contract, createEngine, MemoryLogger } from '../helpers/contract.js';

const RUNS = 200;

/** Strings an attacker would try, plus arbitrary text. */
const hostileString = fc.oneof(
  fc.string(),
  fc.string({ unit: 'binary', maxLength: 40 }),
  fc.constantFrom(
    '</style><script>alert(1)</script>',
    'red;}body{background:url(https://x.example/a)}',
    '{color.primary}',
    '{color.nope}',
    'https://x.example/logo.svg',
    '../../etc/passwd',
    '#/sets/base',
    'expression(alert(1))',
    '\\75 rl(x)',
    '/* */',
    '@import "x"',
    '‮evil',
    '\u0000',
    'wave',
  ),
);

const jsonish = fc.oneof(
  hostileString,
  fc.jsonValue({ maxDepth: 4 }),
  fc.record({ colorSpace: fc.oneof(fc.constantFrom('srgb', 'oklch', 'hsl', 'display-p3'), hostileString), components: fc.array(fc.oneof(fc.double(), fc.constant('none'), hostileString), { maxLength: 4 }), alpha: fc.oneof(fc.double(), hostileString) }),
  fc.record({ value: fc.oneof(fc.double(), fc.integer(), hostileString), unit: fc.oneof(fc.constantFrom('px', 'rem', 'em', 'vw'), hostileString) }),
);

/** Composite values with `null` fields: Terrazzo 2.10 throws on these unless the engine stops them first. */
const nullFields = fc.dictionary(
  fc.constantFrom('0', 'color', 'width', 'style', 'offsetX', 'blur', 'fontFamily', 'fontSize', 'lineHeight', 'position'),
  fc.oneof(fc.constant(null), jsonish),
  { minKeys: 1, maxKeys: 4 },
);

const TOKEN_PATHS = ['color.primary', 'color.accent', 'color.text', 'color.surface', 'radius.card', 'radius.button', 'shadow.card', 'border.card', 'brand.logo'];
const KEY = fc.oneof(fc.constantFrom('color', 'radius', '__proto__', 'constructor', '$ref', '$value', '$type', '$extends', 'a.b', '<b>'), fc.string({ maxLength: 12 }));

/** One rule per block; only `--name: value;` and `color-scheme`, with a conservative value alphabet. */
const CSS_RULE = /^[^{}]+ \{\n(?: {2}(?:--[a-z0-9-]+|color-scheme): [a-z0-9 .,()/-]+;\n)+\}$/;

/**
 * The backdrop contract adds gradients, angles and app-built image URLs: values may contain
 * `deg`, `%`, `*-gradient(…)`, and `url("/…")` whose path comes only from `imageUrl`.
 */
const BACKDROP_RULE = /^[^{}]+ \{\n(?: {2}--[a-z0-9-]+: (?:url\("\/api\/icons\/custom\/theme-[a-z0-9-]+-(?:backdrop|icon)(?:-light|-dark)?"\)|[a-z0-9 .,()/%-])+;\n)+\}$/;

const stopish = fc.oneof(
  jsonish,
  nullFields,
  fc.record({ color: fc.oneof(jsonish, fc.constantFrom('{color.surface}', '{color.accent}', '{backdrop.gradient}')), position: fc.oneof(fc.double(), hostileString) }),
);
const BACKDROP_VALUES: Record<string, fc.Arbitrary<unknown>> = {
  gradient: fc.oneof(jsonish, fc.array(stopish, { maxLength: 20 })),
  'gradient-shape': fc.oneof(hostileString, fc.constantFrom('linear', 'radial', 'conic')),
  'gradient-angle': fc.oneof(jsonish, fc.double(), fc.integer()),
  image: fc.oneof(hostileString, fc.constantFrom('backdrop', 'backdrop-light', 'backdrop-dark', 'backdrop-dim', 'icon', 'icon-dark', 'none', '{brand.icon}')),
  layout: fc.oneof(hostileString, fc.constantFrom('tile', 'cover', 'contain', 'stretch')),
};

function assertInert(diagnostics: readonly Diagnostic[]): void {
  for (const diagnostic of diagnostics) {
    // A parser crash means hostile input got past the engine's own checks: treat it as a finding.
    expect(diagnostic.code).not.toBe('parser-error');
    for (const value of Object.values(diagnostic)) {
      if (typeof value === 'string') {
        expect(value).toMatch(/^[ -~]*$/);
        expect(value).not.toMatch(/[<>&`]/);
      }
    }
  }
}

function assertSafeCss(css: string): void {
  expect(css).not.toMatch(/url|@|\/\*|<|\\|;\s*[a-z-]+\s*:\s*[^;]*\{/i);
  for (const rule of css.trim().split('\n\n')) {
    expect(rule.trim()).toMatch(CSS_RULE);
  }
}

/** Sets a value at a path using own properties only, so keys like `__proto__` never touch real prototypes. */
function setAt(root: Record<string, unknown>, path: readonly string[], value: unknown): void {
  const define = (target: object, key: string, child: unknown): void => {
    Object.defineProperty(target, key, { value: child, enumerable: true, writable: true, configurable: true });
  };
  let node: object = root;
  for (const key of path.slice(0, -1)) {
    const next: unknown = Object.prototype.hasOwnProperty.call(node, key) ? Object.getOwnPropertyDescriptor(node, key)?.value : undefined;
    if (typeof next === 'object' && next !== null) {
      node = next;
    } else {
      const created = {};
      define(node, key, created);
      node = created;
    }
  }
  define(node, path[path.length - 1] ?? 'x', value);
}

describe('fuzzing', () => {
  test('arbitrary JSON never throws, and diagnostics stay inert', async () => {
    const engine = createEngine();
    await fc.assert(
      fc.asyncProperty(fc.oneof(fc.jsonValue({ maxDepth: 6 }), fc.dictionary(KEY, jsonish, { maxKeys: 6 }), hostileString), async (source) => {
        const result = await engine.validate('fuzz', source);
        assertInert(result.errors);
        if (result.ok) {
          assertSafeCss(result.theme.toCss());
        }
      }),
      { numRuns: RUNS },
    );
  });

  test('a valid theme with one value replaced either fails cleanly or emits safe CSS', async () => {
    const engine = createEngine();
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...TOKEN_PATHS), fc.oneof(jsonish, nullFields, fc.array(nullFields, { maxLength: 3 })), async (path, value) => {
        const theme = structuredClone(sunset) as Record<string, unknown>;
        setAt(theme, [...path.split('.'), '$value'], value);
        const result = await engine.validate('fuzz', theme);
        assertInert(result.errors);
        if (result.ok) {
          assertSafeCss(result.theme.toCss());
          expect(result.theme.resolve()['brand.logo']).toMatch(/^(wave|sun|leaf)$/);
        } else {
          expect(result.errors.length).toBeGreaterThan(0);
        }
      }),
      // Found in CI: Terrazzo threw on a null field inside a shadow.
      { numRuns: RUNS, examples: [['shadow.card', { 0: null }]] },
    );
  });

  test('a valid theme with arbitrary keys inserted never loads unsafe content', async () => {
    const engine = createEngine();
    await fc.assert(
      fc.asyncProperty(fc.array(KEY, { minLength: 1, maxLength: 4 }), jsonish, async (path, value) => {
        const theme = structuredClone(sunset) as Record<string, unknown>;
        setAt(theme, path, value);
        const result = await engine.validate('fuzz', JSON.parse(JSON.stringify(theme)) as unknown);
        assertInert(result.errors);
        if (result.ok) {
          assertSafeCss(result.theme.toCss());
        }
      }),
      { numRuns: RUNS },
    );
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  test('tampered snapshots never throw and never load unsafe content', async () => {
    const engine = createEngine();
    const loaded = await engine.load('ocean', ocean);
    const snapshot = loaded.ok ? loaded.theme.toSnapshot() : undefined;
    const client = new ThemeRuntime({ contract, logger: new MemoryLogger() });
    fc.assert(
      fc.property(fc.array(fc.oneof(KEY, fc.nat({ max: 3 }).map(String)), { minLength: 1, maxLength: 5 }), jsonish, (path, value) => {
        const copy = structuredClone(snapshot) as unknown as Record<string, unknown>;
        setAt(copy, path, value);
        const result = client.loadSnapshot('fuzz', JSON.parse(JSON.stringify(copy)) as unknown);
        assertInert(result.errors);
        if (result.ok) {
          assertSafeCss(result.theme.toCss());
        }
      }),
      { numRuns: RUNS },
    );
  });

  test('backdrop tokens with arbitrary values either fail cleanly or emit safe CSS', async () => {
    const engine = createBackdropEngine();
    const variant = fc.constantFrom('light', 'dark');
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...Object.keys(BACKDROP_VALUES)).chain((key) => fc.tuple(fc.constant(key), BACKDROP_VALUES[key] ?? jsonish, variant)),
        async ([key, value, mode]) => {
          const theme = structuredClone(oceanBackdrop) as unknown as Record<string, unknown>;
          const path = mode === 'light'
            ? ['sets', 'base', 'sources', '0', 'backdrop', key, '$value']
            : ['modifiers', 'mode', 'contexts', 'dark', '0', 'backdrop', key, '$value'];
          setAt(theme, path, value);
          const result = await engine.validate('ocean', JSON.parse(JSON.stringify(theme)) as unknown, { images: 'installed' });
          assertInert(result.errors);
          if (result.ok) {
            const css = result.theme.toCss();
            expect(css).not.toMatch(/@|\/\*|<|\\/);
            for (const rule of css.trim().split('\n\n')) {
              expect(rule.trim()).toMatch(BACKDROP_RULE);
            }
          }
        },
      ),
      { numRuns: RUNS },
    );
  });

  test('tampered backdrop snapshots never throw and never load unsafe content', async () => {
    const engine = createBackdropEngine();
    const loaded = await engine.load('ocean', oceanBackdrop, { images: 'installed' });
    const snapshot = loaded.ok ? loaded.theme.toSnapshot() : undefined;
    const client = new ThemeRuntime({ contract: backdropContract, imageUrl: iconUrl, logger: new MemoryLogger() });
    fc.assert(
      fc.property(fc.nat({ max: 9 }), fc.nat({ max: 1 }), fc.oneof(jsonish, stopish, fc.record({ slot: hostileString, owner: hostileString }), fc.record({ slot: fc.constantFrom('backdrop', 'icon'), owner: hostileString, mode: hostileString })), (index, which, value) => {
        const copy = JSON.parse(JSON.stringify(snapshot)) as { variants: { tokens: [string, unknown][] }[] };
        const entry = copy.variants[which]?.tokens[index];
        if (entry !== undefined) {
          entry[1] = value;
        }
        const result = client.loadSnapshot('fuzz', JSON.parse(JSON.stringify(copy)) as unknown);
        assertInert(result.errors);
        if (result.ok) {
          for (const rule of result.theme.toCss().trim().split('\n\n')) {
            expect(rule.trim()).toMatch(BACKDROP_RULE);
          }
        }
      }),
      { numRuns: RUNS },
    );
  });

  test('loads stay fast for any input', async () => {
    const engine = createEngine();
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...TOKEN_PATHS), jsonish, async (path, value) => {
        const theme = structuredClone(sunset) as Record<string, unknown>;
        setAt(theme, [...path.split('.'), '$value'], value);
        const started = performance.now();
        await engine.validate('fuzz', theme);
        expect(performance.now() - started).toBeLessThan(250);
      }),
      { numRuns: 50 },
    );
  });
});
