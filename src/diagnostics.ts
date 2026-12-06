export type DiagnosticCode =
  | 'invalid-json'
  | 'invalid-theme-name'
  | 'protected-theme'
  | 'circular-inheritance'
  | 'invalid-snapshot'
  | 'unknown-base'
  | 'too-large'
  | 'too-deep'
  | 'too-many-nodes'
  | 'string-too-long'
  | 'forbidden-key'
  | 'unsafe-value'
  | 'external-reference'
  | 'invalid-structure'
  | 'unsupported-property'
  | 'invalid-name'
  | 'too-many-variants'
  | 'undeclared-token'
  | 'missing-token'
  | 'type-mismatch'
  | 'invalid-value'
  | 'unknown-id'
  | 'missing-reference'
  | 'reference-cycle'
  | 'reference-too-deep'
  | 'parser-error'
  | 'low-contrast'
  | 'invalid-bundle'
  | 'invalid-image'
  | 'missing-image'
  | 'unused-image';

export type DiagnosticSeverity = 'error' | 'warning';

/**
 * A problem found while loading a theme. Text taken from the theme is always escaped (`\uXXXX`), and every
 * field is printable ASCII with no `<`, `>`, `&` or backtick, so it cannot carry markup, control
 * characters or bidi tricks. Still render diagnostics as text rather than HTML: the escaping is a safety
 * net, not a licence for `innerHTML`.
 */
export interface Diagnostic {
  readonly code: DiagnosticCode;
  readonly severity: DiagnosticSeverity;
  readonly message: string;
  /** The file label passed to `load` (defaults to `<name>.json`). */
  readonly file: string;
  /** JSON pointer into the submitted document, when known. */
  readonly pointer?: string;
  /** Dotted token path, when the problem belongs to one token. */
  readonly tokenPath?: string;
  /** Variant id, when the problem only appears in one variant. */
  readonly variant?: string;
}

/** A low-contrast pair: a warning by default, an error when loading with `contrast: 'reject'`. */
export interface ContrastWarning extends Diagnostic {
  readonly code: 'low-contrast';
  readonly severity: DiagnosticSeverity;
  readonly foreground: string;
  readonly background: string;
  readonly variant: string;
  /** Measured WCAG contrast ratio, rounded to two decimals. */
  readonly ratio: number;
  readonly minRatio: number;
  /** For a gradient background: the (zero-based) index of the stop with the lowest contrast. */
  readonly stop?: number;
  /** For a translucent background with several `under` colors: the one it was lowest over. */
  readonly under?: string;
}

export interface DiagnosticInit {
  readonly code: DiagnosticCode;
  readonly message: string;
  readonly pointer?: string | undefined;
  readonly tokenPath?: string | undefined;
  readonly variant?: string | undefined;
}

/** Collects diagnostics for one load, dropping exact duplicates reported by several variants. */
export class DiagnosticBag {
  private readonly items: Diagnostic[] = [];
  private readonly seen = new Set<string>();
  public readonly file: string;

  public constructor(file: string) {
    this.file = neutralize(file);
  }

  public get hasErrors(): boolean {
    return this.items.some((item) => item.severity === 'error');
  }

  public get errors(): readonly Diagnostic[] {
    return this.items.filter((item) => item.severity === 'error');
  }

  public error(init: DiagnosticInit): void {
    this.push('error', init);
  }

  public push(severity: DiagnosticSeverity, init: DiagnosticInit): void {
    const message = neutralize(init.message);
    const key = `${init.code}\u0000${init.tokenPath ?? ''}\u0000${init.pointer ?? ''}\u0000${message}`;
    if (this.seen.has(key)) {
      return;
    }
    this.seen.add(key);
    const diagnostic: { -readonly [K in keyof Diagnostic]: Diagnostic[K] } = {
      code: init.code,
      severity,
      message,
      file: this.file,
    };
    if (init.pointer !== undefined) {
      diagnostic.pointer = neutralize(init.pointer);
    }
    if (init.tokenPath !== undefined) {
      diagnostic.tokenPath = neutralize(init.tokenPath);
    }
    if (init.variant !== undefined) {
      diagnostic.variant = neutralize(init.variant);
    }
    this.items.push(Object.freeze(diagnostic));
  }
}

/**
 * Characters that may appear as-is when theme text is quoted in a diagnostic. Everything else, including
 * quotes, `<`, `>`, `&`, backslash, control characters and all non-ASCII, is written as `\uXXXX`.
 */
const QUOTE_SAFE = /[A-Za-z0-9 _.,:;!?@#$%*+=/~^|[\]{}()-]/;
/** Anything outside printable ASCII, plus `< > & \``: never allowed in a diagnostic field, whatever produced it. */
const NEVER_IN_OUTPUT = /[^\u0020-\u007e]|[<>&`]/gu;
/** JSON pointer segment characters kept as-is; others are percent-encoded (UTF-8), like a URI fragment. */
const POINTER_SAFE = /[A-Za-z0-9_.$-]/;
const MAX_QUOTED = 64;

/** Escapes one code point (callers iterate strings by code point). */
function unicodeEscape(character: string): string {
  const code = character.codePointAt(0) ?? 0;
  return code > 0xffff ? `\\u{${code.toString(16)}}` : `\\u${code.toString(16).padStart(4, '0')}`;
}

let utf8: { encode(input: string): Uint8Array } | undefined;

/** Escapes untrusted text so it is inert in HTML text, HTML attributes, JavaScript strings and logs. */
export function escapeText(text: string): string {
  let out = '';
  for (const character of text) {
    out += QUOTE_SAFE.test(character) ? character : unicodeEscape(character);
  }
  return out;
}

/** Quotes untrusted text for a diagnostic message: escaped, truncated, and wrapped in double quotes. */
export function quote(text: string): string {
  let shown = '';
  let count = 0;
  for (const character of text) {
    if (count === MAX_QUOTED) {
      shown += '...';
      break;
    }
    shown += character;
    count += 1;
  }
  return `"${escapeText(shown)}"`;
}

function encodePointerSegment(segment: string): string {
  let out = '';
  for (const character of segment.replaceAll('~', '~0').replaceAll('/', '~1')) {
    if (POINTER_SAFE.test(character) || character === '~') {
      out += character;
    } else {
      utf8 ??= new TextEncoder();
      for (const byte of utf8.encode(character)) {
        out += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
      }
    }
  }
  return out;
}

/**
 * Builds a JSON pointer (RFC 6901). Characters outside letters, digits and `_ . $ -` are percent-encoded,
 * as in the URI fragment form, so pointers are safe to display; decode with `decodeURIComponent` per segment.
 */
export function pointerOf(segments: readonly (string | number)[]): string {
  return segments.map((segment) => `/${encodePointerSegment(String(segment))}`).join('');
}

/** Last line of defence: every diagnostic field is printable ASCII without markup characters. */
function neutralize(text: string): string {
  return text.replace(NEVER_IN_OUTPUT, unicodeEscape);
}
