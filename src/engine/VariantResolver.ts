import type { ThemeContract } from '../contract/ThemeContract.js';
import type { TokenContract, TokenValue } from '../contract/tokenTypes.js';
import { escapeText, pointerOf, quote, type DiagnosticBag } from '../diagnostics.js';
import { isJsonArray, isJsonObject, own, type JsonValue } from '../json.js';
import { COLOR_SPACES } from '../values/ColorValue.js';
import { DIMENSION_UNITS } from '../values/DimensionValue.js';
import type { TerrazzoAdapter } from '../parse/TerrazzoAdapter.js';
import type { ThemeDocument } from '../parse/ThemeDocument.js';
import { TokenCollector, type CollectedToken } from '../parse/TokenCollector.js';
import { aliasTarget, checkReferences } from '../parse/references.js';
import type { ThemeLimits } from '../safety/limits.js';
import { convertValue, ValueError } from '../values/convert.js';

export interface VariantRequest {
  readonly input: Readonly<Record<string, string>>;
  /** Variant id for diagnostics; `undefined` when the theme has no modifiers. */
  readonly variantId: string | undefined;
}

/** The JSON shape each DTCG type needs at the top level; checked before the parser, which can crash on others. */
function shapeProblem(dtcgType: string, value: JsonValue): string | undefined {
  const isObject = isJsonObject(value);
  switch (dtcgType) {
    case 'string':
      return typeof value === 'string' ? undefined : 'Expected a string.';
    case 'number':
      return typeof value === 'number' ? undefined : 'Expected a number.';
    case 'gradient':
      return isJsonArray(value) && value.length > 0 && value.every((stop) => isJsonObject(stop))
        ? undefined
        : 'Expected a gradient: a non-empty array of { color, position } stops.';
    case 'shadow':
      return isObject || (isJsonArray(value) && value.length > 0 && value.every((layer) => isJsonObject(layer) || aliasTarget(layer) !== undefined))
        ? undefined
        : 'Expected a shadow object or a non-empty array of them.';
    case 'color': {
      const space = isObject ? own(value, 'colorSpace') : undefined;
      if (!isObject) {
        return 'Expected a color object.';
      }
      return typeof space === 'string' && !(COLOR_SPACES as readonly string[]).includes(space) && aliasTarget(space) === undefined
        ? `Unsupported color space ${quote(space)}; use one of ${COLOR_SPACES.join(', ')}.`
        : undefined;
    }
    case 'dimension': {
      const unit = isObject ? own(value, 'unit') : undefined;
      if (!isObject) {
        return 'Expected a dimension object.';
      }
      return typeof unit === 'string' && !(DIMENSION_UNITS as readonly string[]).includes(unit)
        ? `Unsupported unit ${quote(unit)}; use one of ${DIMENSION_UNITS.join(', ')}.`
        : undefined;
    }
    default:
      return isObject ? undefined : `Expected a ${dtcgType} object.`;
  }
}

/**
 * Where a `null` sits inside a token value, as path segments, or `undefined` if there is none. DTCG never
 * uses `null`, and Terrazzo 2.10 throws on it as a field of a composite value (shadow, border,
 * typography, gradient stop), so it is refused before parsing. Iterative, like `referencesIn`.
 */
function nullPath(value: JsonValue): readonly (string | number)[] | undefined {
  const stack: { readonly value: JsonValue; readonly path: readonly (string | number)[] }[] = [{ value, path: [] }];
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    if (item.value === null) {
      return item.path;
    }
    if (isJsonArray(item.value)) {
      const path = item.path;
      item.value.forEach((child, index) => stack.push({ value: child, path: [...path, index] }));
    } else if (isJsonObject(item.value)) {
      const path = item.path;
      for (const [key, child] of Object.entries(item.value)) {
        stack.push({ value: child, path: [...path, key] });
      }
    }
  }
  return undefined;
}

/** Produces the validated token values for one variant, or reports why it can't. */
export class VariantResolver<TTokens extends TokenContract> {
  private readonly contract: ThemeContract<TTokens>;
  private readonly limits: ThemeLimits;
  private readonly adapter: TerrazzoAdapter;
  private readonly bag: DiagnosticBag;

  public constructor(contract: ThemeContract<TTokens>, limits: ThemeLimits, adapter: TerrazzoAdapter, bag: DiagnosticBag) {
    this.contract = contract;
    this.limits = limits;
    this.adapter = adapter;
    this.bag = bag;
  }

  public async resolve(document: ThemeDocument, request: VariantRequest): Promise<ReadonlyMap<string, TokenValue> | undefined> {
    const variant = request.variantId;
    const collected = new TokenCollector(this.bag, variant, this.limits.maxTokens).collect(document.sourcesFor(request.input));
    if (collected === undefined || !this.checkContract(collected, variant)) {
      return undefined;
    }
    if (!checkReferences(collected, this.limits.maxReferenceDepth, this.bag, variant)) {
      return undefined;
    }
    const outcome = await this.adapter.parseTokens(
      [...collected.values()].map((token) => ({ path: token.path, type: this.contract.dtcgTypeOf(token.path) ?? '', value: token.value })),
    );
    if (!outcome.ok) {
      for (const failure of outcome.failures) {
        const origin = failure.tokenPath === undefined ? undefined : collected.get(failure.tokenPath);
        this.bag.error({
          code: failure.tokenPath === undefined ? 'parser-error' : 'invalid-value',
          message:
            failure.tokenPath === undefined
              ? escapeText(failure.message)
              : `Token ${quote(failure.tokenPath)}: ${escapeText(failure.message)}`,
          tokenPath: failure.tokenPath,
          pointer: origin?.pointer,
          variant,
        });
      }
      return undefined;
    }
    const values = new Map<string, TokenValue>();
    let ok = true;
    for (const path of this.contract.paths) {
      const spec = this.contract.specOf(path);
      const parsed = outcome.tokens.get(path);
      if (spec === undefined || parsed === undefined) {
        throw new Error(`Parser output is missing ${path}.`);
      }
      try {
        values.set(path, convertValue(spec, parsed.value, collected.get(path)?.owner));
      } catch (error: unknown) {
        if (!(error instanceof ValueError)) {
          throw error;
        }
        ok = false;
        this.bag.error({
          code: spec.kind === 'id' ? 'unknown-id' : 'invalid-value',
          message: `Token ${quote(path)}: ${error.message}`,
          tokenPath: path,
          pointer: collected.get(path)?.pointer,
          variant,
        });
      }
    }
    return ok ? values : undefined;
  }

  private checkContract(collected: ReadonlyMap<string, CollectedToken>, variant: string | undefined): boolean {
    let ok = true;
    for (const token of collected.values()) {
      const expected = this.contract.dtcgTypeOf(token.path);
      if (expected === undefined) {
        ok = false;
        this.bag.error({
          code: 'undeclared-token',
          message: `Token ${quote(token.path)} is not declared in the contract, so themes cannot set it.`,
          tokenPath: token.path,
          pointer: token.pointer,
          variant,
        });
        continue;
      }
      if (token.type !== undefined && token.type !== expected) {
        ok = false;
        this.bag.error({
          code: 'type-mismatch',
          message: `Token ${quote(token.path)} must be of type "${expected}", not ${quote(token.type)}.`,
          tokenPath: token.path,
          pointer: token.pointer,
          variant,
        });
        continue;
      }
      if (this.contract.specOf(token.path)?.kind === 'image' && aliasTarget(token.value) !== undefined) {
        ok = false;
        this.bag.error({
          code: 'invalid-value',
          message: `Token ${quote(token.path)}: image tokens cannot be aliases; set the slot name or "none".`,
          tokenPath: token.path,
          pointer: token.pointer,
          variant,
        });
        continue;
      }
      const nullAt = nullPath(token.value);
      if (nullAt !== undefined) {
        ok = false;
        this.bag.error({
          code: 'invalid-value',
          message: `Token ${quote(token.path)}: null is not a valid value${nullAt.length === 0 ? '' : ` (at ${pointerOf(nullAt)})`}.`,
          tokenPath: token.path,
          pointer: `${token.pointer}${pointerOf(nullAt)}`,
          variant,
        });
        continue;
      }
      const shape = aliasTarget(token.value) === undefined ? shapeProblem(expected, token.value) : undefined;
      if (shape !== undefined) {
        ok = false;
        this.bag.error({ code: 'invalid-value', message: `Token ${quote(token.path)}: ${shape}`, tokenPath: token.path, pointer: token.pointer, variant });
        continue;
      }
      const target = aliasTarget(token.value);
      const targetType = target === undefined ? undefined : this.contract.dtcgTypeOf(target);
      if (target !== undefined && targetType !== undefined && targetType !== expected) {
        ok = false;
        this.bag.error({
          code: 'type-mismatch',
          message: `Token ${quote(token.path)} must be of type "${expected}" but references ${quote(target)} of type "${targetType}".`,
          tokenPath: token.path,
          pointer: token.pointer,
          variant,
        });
      }
    }
    const missing = this.contract.paths.filter((path) => !collected.has(path));
    for (const path of missing) {
      ok = false;
      this.bag.error({
        code: 'missing-token',
        message: `Token ${quote(path)} is required by the contract but the theme does not define it.`,
        tokenPath: path,
        variant,
      });
    }
    return ok;
  }
}
