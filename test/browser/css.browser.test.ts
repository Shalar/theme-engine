import { afterEach, describe, expect, test } from 'vitest';
import ocean from '../fixtures/ocean.json' with { type: 'json' };
import sunset from '../fixtures/sunset.json' with { type: 'json' };
import oceanBackdrop from '../fixtures/ocean-backdrop.json' with { type: 'json' };
import { defineContract, ThemeEngine, token } from '../../src/index.js';
import { ThemeRuntime } from '../../src/runtime.js';
import { createBackdropEngine } from '../helpers/backdrop.js';
import { contract, createEngine, MemoryLogger } from '../helpers/contract.js';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

function applyCss(css: string): void {
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);
  cleanups.push(() => {
    style.remove();
  });
}

/** An element styled only through the theme's variables, inside a themed container. */
function probe(attributes: Record<string, string>, cssVar: (path: 'color.primary' | 'color.surface' | 'radius.card' | 'shadow.card' | 'border.card') => string): HTMLElement {
  const host = document.createElement('div');
  for (const [name, value] of Object.entries(attributes)) {
    host.setAttribute(name, value);
  }
  const element = document.createElement('div');
  element.style.color = cssVar('color.primary');
  element.style.backgroundColor = cssVar('color.surface');
  element.style.borderRadius = cssVar('radius.card');
  element.style.boxShadow = cssVar('shadow.card');
  element.style.border = cssVar('border.card');
  host.append(element);
  document.body.append(host);
  cleanups.push(() => {
    host.remove();
  });
  return element;
}

describe('CSS in a real browser', () => {
  test('the browser applies the CSS and computes the expected values', async () => {
    const engine = createEngine();
    await engine.load('sunset', sunset);
    const theme = engine.getTheme('sunset');
    applyCss(theme.toCss());
    const element = probe({ 'data-theme': 'sunset' }, (path) => theme.cssVar(path));
    const style = getComputedStyle(element);
    expect(style.color).toBe('rgb(230, 89, 26)');
    expect(style.backgroundColor).toBe('rgb(255, 247, 235)');
    expect(style.borderTopLeftRadius).toBe('12px');
    expect(style.borderTopStyle).toBe('dashed');
    expect(style.borderTopWidth).toBe('2px');
    expect(style.boxShadow).toContain('inset');
  });

  test('default data-theme and data-mode selectors apply the right values', async () => {
    const engine = createEngine();
    await engine.load('ocean', ocean);
    await engine.load('sunset', sunset);
    const theme = engine.getTheme('ocean');
    applyCss(theme.toCss() + engine.getTheme('sunset').toCss());
    const cssVar = (path: Parameters<typeof theme.cssVar>[0]): string => theme.cssVar(path);
    const bare = getComputedStyle(probe({ 'data-theme': 'ocean' }, cssVar));
    const light = getComputedStyle(probe({ 'data-theme': 'ocean', 'data-mode': 'light' }, cssVar));
    const dark = getComputedStyle(probe({ 'data-theme': 'ocean', 'data-mode': 'dark' }, cssVar));
    const other = getComputedStyle(probe({ 'data-theme': 'sunset', 'data-mode': 'dark' }, cssVar));
    expect(bare.color).toBe('rgb(0, 102, 204)');
    expect(light.color).toBe('rgb(0, 102, 204)');
    expect(light.backgroundColor).toBe('rgb(255, 255, 255)');
    expect(dark.color).toBe('rgb(102, 179, 255)');
    expect(dark.backgroundColor).toBe('rgb(10, 18, 31)');
    expect(dark.borderTopColor).toBe('rgb(102, 179, 255)');
    expect(dark.borderTopLeftRadius).toBe('8px');
    expect(other.color).toBe('rgb(230, 89, 26)');
  });

  test('custom selectors work', async () => {
    const engine = createEngine({ cssPrefix: 'acme' });
    await engine.load('ocean', ocean);
    const theme = engine.getTheme('ocean');
    applyCss(theme.toCss({ selector: (variant, name) => `.${name}-${variant.input.mode ?? 'light'}` }));
    const cssVar = (path: Parameters<typeof theme.cssVar>[0]): string => theme.cssVar(path);
    expect(getComputedStyle(probe({ class: 'ocean-dark' }, cssVar)).color).toBe('rgb(102, 179, 255)');
    expect(getComputedStyle(probe({ class: 'ocean-light' }, cssVar)).color).toBe('rgb(0, 102, 204)');
    expect(getComputedStyle(probe({ 'data-theme': 'ocean' }, cssVar)).color).toBe('rgb(0, 0, 0)');
  });

  test('every declaration in the generated CSS is accepted by the browser as a custom property', async () => {
    const engine = createEngine();
    await engine.load('ocean', ocean);
    applyCss(engine.getTheme('ocean').toCss());
    const sheet = [...document.styleSheets].at(-1);
    const rules = [...(sheet?.cssRules ?? [])].filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule);
    expect(rules).toHaveLength(3);
    for (const rule of rules) {
      const names = [...rule.style];
      expect(names.length).toBe(8);
      expect(names.every((name) => name.startsWith('--'))).toBe(true);
    }
  });

  test('color-scheme from the contract applies in the browser', async () => {
    const schemeContract = defineContract({ 'color.text': token.color(), scheme: token.id(['light', 'dark']) }, { colorScheme: 'scheme' });
    const engine = new ThemeEngine({ contract: schemeContract, logger: new MemoryLogger() });
    await engine.load('s', {
      version: '2025.10',
      resolutionOrder: [
        { type: 'set', name: 'base', sources: [{ color: { text: { $type: 'color', $value: { colorSpace: 'srgb', components: [0, 0, 0] } } }, scheme: { $type: 'string', $value: 'light' } }] },
        { type: 'modifier', name: 'mode', contexts: { light: [], dark: [{ scheme: { $value: 'dark' } }] } },
      ],
    });
    applyCss(engine.getTheme('s').toCss());
    const host = document.createElement('div');
    host.dataset.theme = 's';
    host.dataset.mode = 'dark';
    document.body.append(host);
    cleanups.push(() => {
      host.remove();
    });
    expect(getComputedStyle(host).colorScheme).toBe('dark');
    host.dataset.mode = 'light';
    expect(getComputedStyle(host).colorScheme).toBe('light');
  });

  test('a snapshot loaded by the runtime styles the page like the full engine', async () => {
    const engine = createEngine();
    await engine.load('ocean', ocean);
    const client = new ThemeRuntime({ contract, logger: new MemoryLogger() });
    expect(client.loadSnapshot('ocean', JSON.stringify(engine.getTheme('ocean').toSnapshot())).ok).toBe(true);
    const theme = client.getTheme('ocean');
    applyCss(theme.toCss());
    const cssVar = (path: Parameters<typeof theme.cssVar>[0]): string => theme.cssVar(path);
    const dark = getComputedStyle(probe({ 'data-theme': 'ocean', 'data-mode': 'dark' }, cssVar));
    expect(dark.color).toBe('rgb(102, 179, 255)');
    expect(dark.backgroundColor).toBe('rgb(10, 18, 31)');
  });
});

describe('backdrop CSS in a real browser', () => {
  test('the backdrop properties compute to an image layer over a gradient, per mode', async () => {
    const engine = createBackdropEngine();
    const result = await engine.load('ocean', oceanBackdrop, { images: 'installed' });
    expect(result.errors).toEqual([]);
    applyCss(engine.getTheme('ocean').toCss());
    const element = document.createElement('div');
    element.style.backgroundImage = 'var(--backdrop-layers)';
    element.style.backgroundRepeat = 'var(--backdrop-repeat)';
    element.style.backgroundSize = 'var(--backdrop-size)';
    element.style.backgroundPosition = 'var(--backdrop-position)';
    element.setAttribute('data-theme', 'ocean');
    document.body.append(element);
    cleanups.push(() => {
      element.remove();
    });
    const light = getComputedStyle(element);
    expect(light.backgroundImage).toMatch(/^url\("http[^"]+\/api\/icons\/custom\/theme-ocean-backdrop"\), linear-gradient\(135deg, rgb\(255, 255, 255\) 0%, /);
    expect(light.backgroundRepeat).toBe('repeat, no-repeat');
    expect(light.backgroundSize).toBe('96px auto, 100% 100%');
    element.setAttribute('data-mode', 'dark');
    const dark = getComputedStyle(element);
    expect(dark.backgroundImage).toMatch(/^url\("[^"]+"\), radial-gradient\(/);
    expect(dark.backgroundSize).toBe('cover, 100% 100%');
    expect(dark.backgroundPosition).toBe('50% 50%, 0px 0px');
  });
});
