import { pointerOf, quote, type DiagnosticBag } from '../diagnostics.js';
import { createObject, type JsonValue } from '../json.js';
import type { ThemeLimits } from './limits.js';

/**
 * Names that reach `Object.prototype` when used as a lookup key (`__proto__`, `constructor`, `toString`, …).
 * Parsers look up author-supplied names such as color spaces in plain objects, so these are rejected as
 * keys and as token values.
 */
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype', ...Object.getOwnPropertyNames(Object.prototype)]);
/** Keys: an optional `$` then letters, digits, `_` and `-`. */
const KEY_PATTERN = /^\$?[A-Za-z0-9_-]{1,64}$/;
/** Inside `$extensions`, keys are conventionally reverse-domain names such as `com.example.tool`. */
const INERT_KEY_PATTERN = /^\$?[A-Za-z0-9_.-]{1,128}$/;
/** The only `$ref` targets allowed: sets and modifiers inside the same resolver document. */
export const INTERNAL_REF_PATTERN = /^#\/(sets|modifiers)\/([A-Za-z0-9_-]{1,64})$/;
/** A whole-string DTCG alias, e.g. `{color.primary}`. Path validity is checked later. */
export const ALIAS_PATTERN = /^\{([^{}]{1,256})\}$/;
const UNSAFE_CHARACTERS = /[;{}<>\\`"'()\u0000-\u001f\u007f]/;
const UNSAFE_SEQUENCES = [/\/\*/, /\*\//, /url\s*\(/i, /@import/i, /expression\s*\(/i];
const URL_OR_PATH = /^[A-Za-z][A-Za-z0-9+.-]*:|\/|^~|^\.\.?$/;
/** Keys whose string content is never emitted or parsed, so only size limits apply below them. */
const INERT_KEYS: ReadonlySet<string> = new Set(['$description', '$extensions', '$schema']);
const MAX_REPORTED = 50;

interface Frame {
  readonly value: unknown;
  readonly path: readonly (string | number)[];
  readonly depth: number;
  readonly inert: boolean;
  readonly assign: (clean: JsonValue) => void;
}

class PrescanAbort extends Error {
  public constructor() {
    super('Prescan stopped.');
  }
}

/**
 * Validates untrusted input before any parser sees it and returns a clean copy built only from plain
 * JSON values on null-prototype objects. Returns `undefined` when the input is rejected.
 */
export class Prescan {
  private readonly limits: ThemeLimits;
  private readonly bag: DiagnosticBag;
  private nodes = 0;
  private size = 0;
  private reported = 0;

  public constructor(limits: ThemeLimits, bag: DiagnosticBag) {
    this.limits = limits;
    this.bag = bag;
  }

  public run(input: unknown): JsonValue | undefined {
    let result: JsonValue | undefined;
    const stack: Frame[] = [
      { value: input, path: [], depth: 0, inert: false, assign: (clean): void => { result = clean; } },
    ];
    try {
      for (let frame = stack.pop(); frame !== undefined; frame = stack.pop()) {
        this.visit(frame, stack);
      }
    } catch (error: unknown) {
      if (error instanceof PrescanAbort) {
        return undefined;
      }
      throw error;
    }
    return this.reported > 0 ? undefined : result;
  }

  private visit(frame: Frame, stack: Frame[]): void {
    this.nodes += 1;
    if (this.nodes > this.limits.maxNodes) {
      this.abort('too-many-nodes', `The theme has more than ${this.limits.maxNodes} JSON values.`, frame.path);
    }
    const { value } = frame;
    if (value === null || typeof value === 'boolean') {
      this.grow(8, frame.path);
      frame.assign(value);
      return;
    }
    if (typeof value === 'number') {
      this.grow(8, frame.path);
      if (!Number.isFinite(value)) {
        this.report('invalid-structure', 'Numbers must be finite.', frame.path);
        return;
      }
      frame.assign(value);
      return;
    }
    if (typeof value === 'string') {
      this.visitString(value, frame);
      return;
    }
    if (typeof value !== 'object') {
      this.report('invalid-structure', `A ${typeof value} is not a JSON value.`, frame.path);
      return;
    }
    if (frame.depth >= this.limits.maxDepth) {
      this.abort('too-deep', `The theme nests deeper than ${this.limits.maxDepth} levels.`, frame.path);
    }
    if (Object.getOwnPropertySymbols(value).length > 0) {
      this.report('invalid-structure', 'Symbol keys are not allowed.', frame.path);
      return;
    }
    if (Array.isArray(value)) {
      this.visitArray(value, frame, stack);
      return;
    }
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      this.report('invalid-structure', 'Only plain objects are allowed.', frame.path);
      return;
    }
    this.visitObject(value, frame, stack);
  }

  private visitString(value: string, frame: Frame): void {
    this.grow(value.length + 2, frame.path);
    if (value.length > this.limits.maxStringLength) {
      this.report('string-too-long', `Strings are limited to ${this.limits.maxStringLength} characters.`, frame.path);
      return;
    }
    if (!frame.inert) {
      const problem = Prescan.stringProblem(value);
      if (problem !== undefined) {
        this.report(problem.code, problem.message, frame.path);
        return;
      }
    }
    frame.assign(value);
  }

  private visitArray(value: readonly unknown[], frame: Frame, stack: Frame[]): void {
    const keys = Object.keys(value);
    if (keys.length !== value.length) {
      this.report('invalid-structure', 'Arrays must not be sparse or carry extra properties.', frame.path);
      return;
    }
    const clean: JsonValue[] = new Array<JsonValue>(value.length);
    frame.assign(clean);
    for (let index = value.length - 1; index >= 0; index -= 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, index);
      if (descriptor === undefined || !('value' in descriptor)) {
        this.report('invalid-structure', 'Accessor properties are not allowed.', [...frame.path, index]);
        continue;
      }
      stack.push({
        value: descriptor.value,
        path: [...frame.path, index],
        depth: frame.depth + 1,
        inert: frame.inert,
        assign: (item): void => { clean[index] = item; },
      });
    }
  }

  private visitObject(value: object, frame: Frame, stack: Frame[]): void {
    const clean = createObject();
    frame.assign(clean);
    const keys = Object.getOwnPropertyNames(value);
    for (let index = keys.length - 1; index >= 0; index -= 1) {
      const key = keys[index] ?? '';
      const path = [...frame.path, key];
      this.grow(key.length + 2, path);
      if (FORBIDDEN_KEYS.has(key)) {
        this.report('forbidden-key', `The key ${quote(key)} is not allowed.`, path);
        continue;
      }
      if (!(frame.inert ? INERT_KEY_PATTERN : KEY_PATTERN).test(key)) {
        this.report('invalid-name', `The key ${quote(key)} must use letters, digits, "_" and "-", optionally after "$".`, path);
        continue;
      }
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor === undefined || !('value' in descriptor) || descriptor.enumerable !== true) {
        this.report('invalid-structure', 'Accessor and hidden properties are not allowed.', path);
        continue;
      }
      const child: unknown = descriptor.value;
      if (key === '$ref' && !this.checkRef(child, path)) {
        continue;
      }
      stack.push({
        value: child,
        path,
        depth: frame.depth + 1,
        inert: frame.inert || INERT_KEYS.has(key) || key === '$ref',
        assign: (item): void => { clean[key] = item; },
      });
    }
  }

  private checkRef(target: unknown, path: readonly (string | number)[]): boolean {
    if (typeof target === 'string' && INTERNAL_REF_PATTERN.test(target)) {
      return true;
    }
    const shown = typeof target === 'string' ? ` ${quote(target)}` : '';
    this.report(
      'external-reference',
      `Reference${shown} is not allowed: themes must be self-contained, and "$ref" may only point to "#/sets/<name>" or "#/modifiers/<name>".`,
      path,
    );
    return false;
  }

  /** Returns why a token string is unsafe, or `undefined` if it is acceptable. */
  public static stringProblem(value: string): { code: 'unsafe-value' | 'external-reference'; message: string } | undefined {
    if (FORBIDDEN_KEYS.has(value)) {
      return { code: 'unsafe-value', message: `The value ${quote(value)} is a reserved JavaScript name and is not allowed.` };
    }
    const alias = ALIAS_PATTERN.exec(value);
    const body = alias?.[1] ?? value;
    if (UNSAFE_CHARACTERS.test(body) || UNSAFE_SEQUENCES.some((pattern) => pattern.test(body))) {
      return { code: 'unsafe-value', message: `The value ${quote(value)} contains characters that are not allowed in theme values.` };
    }
    if (URL_OR_PATH.test(body)) {
      return { code: 'external-reference', message: `The value ${quote(value)} looks like a URL or file path, which themes cannot use.` };
    }
    return undefined;
  }

  private grow(amount: number, path: readonly (string | number)[]): void {
    this.size += amount;
    if (this.size > this.limits.maxBytes) {
      this.abort('too-large', `The theme is larger than ${this.limits.maxBytes} characters.`, path);
    }
  }

  private report(
    code: 'invalid-structure' | 'string-too-long' | 'forbidden-key' | 'invalid-name' | 'unsafe-value' | 'external-reference',
    message: string,
    path: readonly (string | number)[],
  ): void {
    this.reported += 1;
    this.bag.error({ code, message, pointer: pointerOf(path) });
    if (this.reported >= MAX_REPORTED) {
      throw new PrescanAbort();
    }
  }

  private abort(code: 'too-many-nodes' | 'too-deep' | 'too-large', message: string, path: readonly (string | number)[]): never {
    this.bag.error({ code, message, pointer: pointerOf(path) });
    throw new PrescanAbort();
  }
}
