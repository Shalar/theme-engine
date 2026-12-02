import { PATH_SEGMENT_PATTERN } from '../contract/ThemeContract.js';
import { pointerOf, quote, type DiagnosticBag } from '../diagnostics.js';
import { isJsonObject, own, type JsonObject, type JsonValue } from '../json.js';
import type { TokenSource } from './ThemeDocument.js';

const GROUP_META: ReadonlySet<string> = new Set(['$type', '$description', '$extensions', '$deprecated']);
const TOKEN_META: ReadonlySet<string> = new Set(['$type', '$value', '$description', '$extensions', '$deprecated']);

export interface CollectedToken {
  readonly path: string;
  /** The token's `$type`, or the nearest group's, from the source that defined it. */
  readonly type: string | undefined;
  readonly value: JsonValue;
  readonly file: string;
  /** The theme that defined this token. */
  readonly owner: string;
  readonly pointer: string;
}

/** Merges token sources in order: a later definition of a token replaces the earlier one whole. */
export class TokenCollector {
  private readonly tokens = new Map<string, CollectedToken>();
  private readonly bag: DiagnosticBag;
  private readonly variant: string | undefined;
  private readonly maxTokens: number;
  private overflow = false;

  public constructor(bag: DiagnosticBag, variant: string | undefined, maxTokens: number) {
    this.bag = bag;
    this.variant = variant;
    this.maxTokens = maxTokens;
  }

  public collect(sources: readonly TokenSource[]): ReadonlyMap<string, CollectedToken> | undefined {
    const errorsBefore = this.bag.errors.length;
    for (const source of sources) {
      this.walkGroup(source.tree, [], undefined, source, source.pointer);
      if (this.overflow) {
        break;
      }
    }
    return this.bag.errors.length > errorsBefore ? undefined : this.tokens;
  }

  private walkGroup(
    group: JsonObject,
    segments: readonly string[],
    inheritedType: string | undefined,
    source: TokenSource,
    pointer: readonly (string | number)[],
  ): void {
    const groupType = this.readType(group, [...pointer], segments) ?? inheritedType;
    for (const [key, child] of Object.entries(group)) {
      const childPointer = [...pointer, key];
      if (key.startsWith('$')) {
        if (!GROUP_META.has(key)) {
          this.fail('unsupported-property', `Group property ${quote(key)} is not supported.`, childPointer, segments);
        }
        continue;
      }
      const childSegments = [...segments, key];
      if (!PATH_SEGMENT_PATTERN.test(key)) {
        this.fail('invalid-name', `Token and group names must be lowercase letters, digits and "-"; got ${quote(key)}.`, childPointer, childSegments);
        continue;
      }
      if (!isJsonObject(child)) {
        this.fail('invalid-structure', `${quote(childSegments.join('.'))} must be a token or a group object.`, childPointer, childSegments);
        continue;
      }
      if (own(child, '$value') !== undefined) {
        this.addToken(child, childSegments, groupType, source, childPointer);
      } else {
        this.walkGroup(child, childSegments, groupType, source, childPointer);
      }
      if (this.overflow) {
        return;
      }
    }
  }

  private addToken(
    node: JsonObject,
    segments: readonly string[],
    inheritedType: string | undefined,
    source: TokenSource,
    pointer: readonly (string | number)[],
  ): void {
    for (const key of Object.keys(node)) {
      if (!TOKEN_META.has(key)) {
        this.fail('unsupported-property', `Token property ${quote(key)} is not supported.`, [...pointer, key], segments);
      }
    }
    const path = segments.join('.');
    for (let length = 1; length < segments.length; length += 1) {
      this.tokens.delete(segments.slice(0, length).join('.'));
    }
    const prefix = `${path}.`;
    for (const existing of this.tokens.keys()) {
      if (existing.startsWith(prefix)) {
        this.tokens.delete(existing);
      }
    }
    this.tokens.set(path, {
      path,
      type: this.readType(node, pointer, segments) ?? inheritedType,
      value: own(node, '$value') ?? null,
      file: source.file,
      owner: source.owner,
      pointer: pointerOf([...pointer, '$value']),
    });
    if (this.tokens.size > this.maxTokens) {
      this.overflow = true;
      this.fail('too-large', `The theme defines more than ${this.maxTokens} tokens.`, pointer, segments);
    }
  }

  private readType(node: JsonObject, pointer: readonly (string | number)[], segments: readonly string[]): string | undefined {
    const type = own(node, '$type');
    if (type === undefined) {
      return undefined;
    }
    if (typeof type !== 'string') {
      this.fail('invalid-structure', '"$type" must be a string.', [...pointer, '$type'], segments);
      return undefined;
    }
    return type;
  }

  private fail(
    code: 'unsupported-property' | 'invalid-name' | 'invalid-structure' | 'too-large',
    message: string,
    pointer: readonly (string | number)[],
    segments: readonly string[],
  ): void {
    this.bag.error({
      code,
      message,
      pointer: pointerOf(pointer),
      tokenPath: segments.length > 0 ? segments.join('.') : undefined,
      variant: this.variant,
    });
  }
}
