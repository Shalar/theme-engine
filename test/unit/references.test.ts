import { describe, expect, test } from 'vitest';
import chained from '../fixtures/chained-references.json' with { type: 'json' };
import cycle from '../fixtures/reference-cycle.json' with { type: 'json' };
import missing from '../fixtures/missing-reference.json' with { type: 'json' };
import { ThemeEngine } from '../../src/index.js';
import { contract, createEngine, MemoryLogger } from '../helpers/contract.js';
import { merged, sunsetTheme } from '../helpers/themes.js';

describe('references', () => {
  test('chained references resolve to the final value', async () => {
    const engine = createEngine();
    const result = await engine.load('chain', merged(sunsetTheme(), chained));
    expect(result.ok).toBe(true);
    const expected = engine.getToken('chain', 'color.text').toHex();
    expect(engine.getToken('chain', 'color.accent').toHex()).toBe(expected);
    expect(engine.getToken('chain', 'color.primary').toHex()).toBe(expected);
    expect(engine.getToken('chain', 'border.card').color.toHex()).toBe(expected);
  });

  test('a missing reference gives a diagnostic naming the token', async () => {
    const engine = createEngine();
    const result = await engine.load('broken', merged(sunsetTheme(), missing));
    expect(result.ok).toBe(false);
    expect(result.errors).toContainEqual(
      expect.objectContaining({
        code: 'missing-reference',
        tokenPath: 'color.accent',
        pointer: '/color/accent/$value',
        file: 'broken.json',
      }),
    );
    expect(result.errors[0]?.message).toContain('{color.brand}');
  });

  test('a reference cycle is rejected without hanging', async () => {
    const engine = createEngine();
    const started = performance.now();
    const result = await engine.load('cycle', merged(sunsetTheme(), cycle));
    expect(performance.now() - started).toBeLessThan(500);
    expect(result.ok).toBe(false);
    const diagnostic = result.errors.find((error) => error.code === 'reference-cycle');
    expect(diagnostic?.message).toMatch(/\{color\.\w+\} references .* references \{color\.\w+\}/);
    expect(diagnostic?.tokenPath).toMatch(/^color\./);
  });

  test('a self-reference is a cycle', async () => {
    const engine = createEngine();
    const result = await engine.load('self', merged(sunsetTheme(), { color: { primary: { $value: '{color.primary}' } } }));
    expect(result.errors.map((error) => error.code)).toEqual(['reference-cycle']);
  });

  test('reference chains longer than the limit are rejected', async () => {
    const engine = new ThemeEngine({ contract, limits: { maxReferenceDepth: 1 }, logger: new MemoryLogger() });
    const result = await engine.load('chain', merged(sunsetTheme(), chained));
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toMatchObject({ code: 'reference-too-deep' });
  });

  test('a reference to a token of another type is a type mismatch', async () => {
    const engine = createEngine();
    const result = await engine.load('mixed', merged(sunsetTheme(), { color: { primary: { $value: '{radius.card}' } } }));
    expect(result.errors).toContainEqual(expect.objectContaining({ code: 'type-mismatch', tokenPath: 'color.primary' }));
  });
});
