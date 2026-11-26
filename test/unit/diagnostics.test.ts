import { describe, expect, test } from 'vitest';
import ocean from '../fixtures/ocean.json' with { type: 'json' };
import type { Diagnostic, ThemeLoadOptions } from '../../src/index.js';
import { createEngine } from '../helpers/contract.js';
import { merged, sunsetTheme } from '../helpers/themes.js';

const SCRIPT = '</style><script>alert(1)</script>';
const ATTRIBUTE = '" onmouseover="alert(1)';
const BIDI = 'safe\u202Eexe.txt';

/** Every string field must be printable ASCII with no markup characters. */
const SAFE_FIELD = /^[\u0020-\u007e]*$/;
const MARKUP = /[<>&`]/;

function assertInert(diagnostics: readonly Diagnostic[], payloads: readonly string[]): void {
  expect(diagnostics.length).toBeGreaterThan(0);
  for (const diagnostic of diagnostics) {
    for (const [field, value] of Object.entries(diagnostic)) {
      if (typeof value !== 'string') {
        continue;
      }
      expect(value, `${diagnostic.code}.${field}`).toMatch(SAFE_FIELD);
      expect(value, `${diagnostic.code}.${field}`).not.toMatch(MARKUP);
      for (const payload of payloads) {
        expect(value, `${diagnostic.code}.${field}`).not.toContain(payload);
      }
    }
  }
}

async function diagnosticsFor(name: string, source: unknown, options?: ThemeLoadOptions): Promise<readonly Diagnostic[]> {
  const engine = createEngine();
  await engine.load('ocean', ocean);
  const result = await engine.load(name, source, options);
  expect(result.ok).toBe(false);
  return result.errors;
}

describe('diagnostics never carry theme text unescaped', () => {
  test.each([
    ['a value with markup', merged(sunsetTheme(), { color: { primary: { $value: SCRIPT } } })],
    ['a value that breaks out of an attribute', merged(sunsetTheme(), { color: { primary: { $value: ATTRIBUTE } } })],
    ['a value with a bidi override', merged(sunsetTheme(), { brand: { logo: { $value: BIDI } } })],
    ['a key with markup', merged(sunsetTheme(), { '<img src=x onerror=alert(1)>': { $value: 'x' } })],
    ['a key with an emoji', merged(sunsetTheme(), { '\u{1F3A8}': { $value: 'x' } })],
    ['a $ref with markup', merged(sunsetTheme(), { color: { primary: { $ref: SCRIPT } } })],
    ['an alias with markup', merged(sunsetTheme(), { color: { primary: { $value: `{${SCRIPT}}` } } })],
    ['an inline resolver name with markup', { version: '2025.10', resolutionOrder: [{ type: 'modifier', name: ATTRIBUTE, contexts: { a: [] } }] }],
    ['a value the parser echoes back', merged(sunsetTheme(), { radius: { card: { $value: { value: 'eight', unit: 'px' } } } })],
  ])('%s', async (_label, source) => {
    assertInert(await diagnosticsFor('hostile', source), [SCRIPT, ATTRIBUTE, BIDI, '<img']);
  });

  test('a JSON syntax error does not echo the source', async () => {
    assertInert(await diagnosticsFor('hostile', `{"a": ${SCRIPT}}`), [SCRIPT, '<script']);
  });

  test('theme names, base names and file labels from app code are escaped too', async () => {
    assertInert(await diagnosticsFor(SCRIPT, {}), [SCRIPT]);
    assertInert(await diagnosticsFor('child', {}, { extends: SCRIPT }), [SCRIPT]);
    assertInert(await diagnosticsFor('child', { nope: 1 }, { file: `${SCRIPT}.json` }), [SCRIPT]);
  });

  test('escaped text stays readable', async () => {
    const [diagnostic] = await diagnosticsFor('hostile', merged(sunsetTheme(), { color: { primary: { $value: SCRIPT } } }));
    expect(diagnostic?.message).toContain('"\\u003c/style\\u003e\\u003cscript\\u003ealert(1)\\u003c/script\\u003e"');
    const [emoji] = await diagnosticsFor('hostile', merged(sunsetTheme(), { '\u{1F3A8}': { $value: 'x' } }));
    expect(emoji?.message).toContain('\\u{1f3a8}');
    expect(emoji?.pointer).toBe('/%F0%9F%8E%A8');
    expect(decodeURIComponent(emoji?.pointer?.slice(1) ?? '')).toBe('\u{1F3A8}');
  });

  test('long quoted text is truncated', async () => {
    const [diagnostic] = await diagnosticsFor('hostile', merged(sunsetTheme(), { color: { primary: { $value: `;${'a'.repeat(200)}` } } }));
    expect(diagnostic?.message.length).toBeLessThan(200);
    expect(diagnostic?.message).toContain('...');
  });
});
