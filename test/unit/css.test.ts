import { describe, expect, test } from 'vitest';
import ocean from '../fixtures/ocean.json' with { type: 'json' };
import sunset from '../fixtures/sunset.json' with { type: 'json' };
import { ThemeConfigError } from '../../src/index.js';
import { createEngine } from '../helpers/contract.js';

/** One rule: a selector, then only `--name: value;` declarations. */
const RULE = /^[^{}]+ \{\n(?: {2}--[a-z0-9-]+: [^;{}<>]+;\n)+\}\n$/;

describe('CSS output', () => {
  test('toCss output matches snapshots', async () => {
    const engine = createEngine();
    await engine.load('ocean', ocean);
    await engine.load('sunset', sunset);
    await expect(engine.getTheme('ocean').toCss()).toMatchFileSnapshot('../snapshots/ocean.css');
    await expect(engine.getTheme('sunset').toCss()).toMatchFileSnapshot('../snapshots/sunset.css');
  });

  test('the same input always gives identical output', async () => {
    const first = createEngine();
    const second = createEngine();
    await first.load('ocean', ocean);
    await second.load('ocean', structuredClone(ocean));
    expect(second.getTheme('ocean').toCss()).toBe(first.getTheme('ocean').toCss());
    expect(first.getTheme('ocean').toCss()).toBe(first.getTheme('ocean').toCss());
  });

  test('token key order does not change the output', async () => {
    const reverseKeys = (value: unknown): unknown =>
      Array.isArray(value)
        ? value.map(reverseKeys)
        : typeof value === 'object' && value !== null
          ? Object.fromEntries(Object.entries(value).reverse().map(([key, child]) => [key, reverseKeys(child)]))
          : value;
    const first = createEngine();
    const second = createEngine();
    await first.load('sunset', sunset);
    const reordered = reverseKeys(sunset);
    expect(Object.keys(reordered as object)[0]).toBe('brand');
    await second.load('sunset', reordered);
    expect(second.getTheme('sunset').toCss()).toBe(first.getTheme('sunset').toCss());
  });

  test('toCss output contains only custom property declarations inside the expected selectors', async () => {
    const engine = createEngine();
    await engine.load('ocean', ocean);
    const css = engine.getTheme('ocean').toCss();
    const rules = css.split('\n\n');
    expect(rules).toHaveLength(3);
    for (const rule of rules) {
      expect(rule.endsWith('\n') ? rule : `${rule}\n`).toMatch(RULE);
    }
    expect(rules.map((rule) => rule.slice(0, rule.indexOf(' {')))).toEqual([
      '[data-theme="ocean"]',
      '[data-theme="ocean"][data-mode="light"]',
      '[data-theme="ocean"][data-mode="dark"]',
    ]);
    expect(css).not.toContain('brand-logo');
  });

  test('a theme without modifiers writes one rule', async () => {
    const engine = createEngine();
    await engine.load('sunset', sunset);
    const css = engine.getTheme('sunset').toCss();
    expect(css.match(/\{/g)).toHaveLength(1);
    expect(css.startsWith('[data-theme="sunset"] {')).toBe(true);
  });

  test('custom selectors and prefixes are used', async () => {
    const engine = createEngine({ cssPrefix: 'acme' });
    await engine.load('ocean', ocean);
    const css = engine.getTheme('ocean').toCss({
      selector: (variant, name) => `.theme-${name}.${variant.input.mode ?? 'light'}`,
    });
    expect(css.split('\n\n').map((rule) => rule.slice(0, rule.indexOf(' {')))).toEqual(['.theme-ocean.light', '.theme-ocean.dark']);
    expect(css).toContain('  --acme-color-primary: rgb(0 102 204);');
  });

  test.each(['x { } y', 'a; b', '/* x */ a', '@media x', 'a\nb', ''])('an unsafe custom selector (%j) is refused', async (selector) => {
    const engine = createEngine();
    await engine.load('ocean', ocean);
    expect(() => engine.getTheme('ocean').toCss({ selector: () => selector })).toThrow(ThemeConfigError);
  });

  test('values are written from typed values in each color space', async () => {
    const engine = createEngine();
    await engine.load('sunset', sunset);
    const tokens = engine.getTheme('sunset').resolve();
    expect(tokens['color.accent'].toCss()).toBe('oklch(0.7 0.15 60)');
    expect(tokens['shadow.card'].toCss()).toBe(
      '0px 1px 2px 0px rgb(76.5 25.5 0 / 0.25), inset 0px 0px 0px 1px rgb(255 255 255 / 0.5)',
    );
    expect(tokens['border.card'].toCss()).toBe('2px dashed oklch(0.7 0.15 60)');
  });
});
