import { ThemeConfigError } from '../errors/errors.js';
import type { TokenValue } from '../contract/tokenTypes.js';
import { TypographyValue } from '../values/TypographyValue.js';

export const CSS_PREFIX_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
/** App-supplied selectors may not contain anything that could end the rule or open another. */
const UNSAFE_SELECTOR = /[{};<>\\@\u0000-\u001f\u007f]|\/\*|\*\//;

export function cssVariableName(path: string, prefix: string | undefined): string {
  const name = path.replaceAll('.', '-');
  return prefix === undefined ? `--${name}` : `--${prefix}-${name}`;
}

export function assertPrefix(prefix: string | undefined): void {
  if (prefix !== undefined && !CSS_PREFIX_PATTERN.test(prefix)) {
    throw new ThemeConfigError(`cssPrefix ${JSON.stringify(prefix)} must be lowercase letters, digits and "-", starting with a letter.`);
  }
}

export function assertSelector(selector: string): void {
  if (selector.trim().length === 0 || selector.length > 512 || UNSAFE_SELECTOR.test(selector)) {
    throw new ThemeConfigError(`The selector ${JSON.stringify(selector)} is empty, too long, or contains characters that are not allowed.`);
  }
}

/** `name: value` pairs for one variant, sorted by token path. ID tokens have no CSS form and are skipped. */
export function declarationsFor(values: ReadonlyMap<string, TokenValue>, prefix: string | undefined): readonly (readonly [string, string])[] {
  const declarations: (readonly [string, string])[] = [];
  const paths = [...values.keys()].sort();
  for (const path of paths) {
    const value = values.get(path);
    if (value === undefined || typeof value === 'string') {
      continue;
    }
    const name = cssVariableName(path, prefix);
    declarations.push([name, value.toCss()]);
    if (value instanceof TypographyValue) {
      declarations.push([`${name}-letter-spacing`, value.toCssLetterSpacing()]);
    }
  }
  return declarations;
}

export function writeRule(selector: string, declarations: readonly (readonly [string, string])[]): string {
  const body = declarations.map(([name, value]) => `  ${name}: ${value};`).join('\n');
  return `${selector} {\n${body}\n}\n`;
}
