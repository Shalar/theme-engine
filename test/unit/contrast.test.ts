import { describe, expect, test } from 'vitest';
import ocean from '../fixtures/ocean.json' with { type: 'json' };
import { ColorValue, contrastRatio, defineContract, ThemeEngine, token } from '../../src/index.js';
import { createEngine, MemoryLogger } from '../helpers/contract.js';
import { merged, srgb, sunsetTheme } from '../helpers/themes.js';

describe('contrast warnings', () => {
  test('a low-contrast pair returns a warning with the measured ratio and still loads', async () => {
    const engine = createEngine();
    const result = await engine.load('pale', merged(sunsetTheme(), { color: { text: { $value: srgb(0.8, 0.8, 0.8) } } }));
    expect(result.ok).toBe(true);
    expect(engine.has('pale')).toBe(true);
    expect(result.warnings).toHaveLength(1);
    const [warning] = result.warnings;
    expect(warning).toMatchObject({
      code: 'low-contrast',
      severity: 'warning',
      foreground: 'color.text',
      background: 'color.surface',
      variant: 'default',
      minRatio: 4.5,
    });
    expect(warning?.ratio).toBeGreaterThan(1);
    expect(warning?.ratio).toBeLessThan(4.5);
    expect(warning?.message).toContain(`${warning?.ratio.toFixed(2) ?? ''}:1`);
  });

  test('a passing pair returns no warning', async () => {
    const result = await createEngine().load('sunset', sunsetTheme());
    expect(result.warnings).toEqual([]);
  });

  test('each variant is checked', async () => {
    const dimDark = structuredClone(ocean);
    const dark = dimDark.modifiers.mode.contexts.dark[0] as { color: { text: { $value: unknown } } };
    dark.color.text.$value = srgb(0.15, 0.18, 0.25);
    const result = await createEngine().load('ocean', dimDark);
    expect(result.warnings.map((warning) => warning.variant)).toEqual(['mode=dark']);
  });

  test('a pair can set its own minimum ratio', async () => {
    const contract = defineContract(
      { 'color.text': token.color(), 'color.surface': token.color() },
      { contrastPairs: [{ foreground: 'color.text', background: 'color.surface', minRatio: 3 }] },
    );
    const engine = new ThemeEngine({ contract, logger: new MemoryLogger() });
    // About 3.98:1: passes 3:1, fails 4.5:1.
    const theme = { color: { $type: 'color', text: { $value: srgb(0.5, 0.5, 0.5) }, surface: { $value: srgb(1, 1, 1) } } };
    expect((await engine.load('mid', theme)).warnings).toEqual([]);
    const strict = new ThemeEngine({
      contract: defineContract(
        { 'color.text': token.color(), 'color.surface': token.color() },
        { contrastPairs: [{ foreground: 'color.text', background: 'color.surface' }] },
      ),
      logger: new MemoryLogger(),
    });
    expect((await strict.load('mid', theme)).warnings).toHaveLength(1);
  });

  test('ratios match WCAG reference values', () => {
    const black = new ColorValue('srgb', [0, 0, 0]);
    const white = new ColorValue('srgb', [1, 1, 1]);
    expect(contrastRatio(black, white)).toBeCloseTo(21, 5);
    expect(contrastRatio(white, white)).toBeCloseTo(1, 5);
    // #777777 on white is the classic 4.48:1 near-miss.
    expect(contrastRatio(new ColorValue('srgb', [0x77 / 255, 0x77 / 255, 0x77 / 255]), white)).toBeCloseTo(4.48, 2);
    // Translucent black over white is composited first.
    expect(contrastRatio(new ColorValue('srgb', [0, 0, 0], 0.5), white)).toBeCloseTo(3.98, 1);
    // Other color spaces convert through sRGB.
    expect(contrastRatio(new ColorValue('hsl', [0, 0, 0]), new ColorValue('oklch', [1, 0, 0]))).toBeCloseTo(21, 1);
    expect(contrastRatio(new ColorValue('display-p3', [1, 1, 1]), black)).toBeCloseTo(21, 1);
  });
});
