import type { TokenContract, TokenValue } from '../contract/tokenTypes.js';
import { DiagnosticBag, quote, type Diagnostic } from '../diagnostics.js';
import { Theme, THEME_TOKEN, type ThemeModifier } from '../engine/Theme.js';
import { ThemeRegistry, type ThemeRegistryOptions } from '../engine/ThemeRegistry.js';
import { enumerateVariants } from '../engine/variants.js';
import { isJsonArray, isJsonObject, own, type JsonValue } from '../json.js';
import { CONTEXT_NAME_PATTERN, MODIFIER_NAME_PATTERN } from '../parse/patterns.js';
import { Prescan } from '../safety/Prescan.js';
import { convertValue, ValueError } from '../values/convert.js';

export type ThemeRuntimeOptions<TTokens extends TokenContract> = ThemeRegistryOptions<TTokens>;

export interface SnapshotLoadOptions {
  /** Label used as `file` in diagnostics. Defaults to `<name>.json`. */
  readonly file?: string;
  /** A protected theme can't be replaced or unloaded afterwards. */
  readonly protected?: boolean;
}

export type SnapshotLoadResult<TTokens extends TokenContract> =
  | { readonly ok: true; readonly theme: Theme<TTokens>; readonly errors: readonly [] }
  | { readonly ok: false; readonly errors: readonly Diagnostic[] };

const MAX_MODIFIERS = 8;

/**
 * The light, parser-free side of the engine. It loads snapshots made by `Theme.toSnapshot()` (usually on
 * a server running `ThemeEngine`) and serves the same lookups and CSS. Snapshots cross a network, so they
 * are validated again on load with the same safety limits and value checks.
 */
export class ThemeRuntime<TTokens extends TokenContract> extends ThemeRegistry<TTokens> {
  public constructor(options: ThemeRuntimeOptions<TTokens>) {
    super(options);
  }

  /** Validates and stores a snapshot (parsed JSON or a JSON string). Synchronous; invalid input returns `ok: false`. */
  public loadSnapshot(name: string, snapshot: unknown, options: SnapshotLoadOptions = {}): SnapshotLoadResult<TTokens> {
    const bag = new DiagnosticBag(options.file ?? this.defaultFile(name));
    const fail = (): SnapshotLoadResult<TTokens> => ({ ok: false, errors: bag.errors });
    if (!this.checkName(name, bag, true)) {
      return fail();
    }
    const input = typeof snapshot === 'string' ? this.parse(snapshot, bag) : { value: snapshot };
    const clean = input === undefined ? undefined : new Prescan(this.limits, bag).run(input.value);
    if (clean === undefined) {
      return fail();
    }
    if (!isJsonObject(clean) || own(clean, 'format') !== 'theme-engine-snapshot' || own(clean, 'version') !== 1) {
      this.invalid(bag, 'Not a theme-engine snapshot (expected format "theme-engine-snapshot", version 1).');
      return fail();
    }
    const modifiers = this.readModifiers(own(clean, 'modifiers'), bag);
    const variants = modifiers === undefined ? undefined : enumerateVariants(modifiers, this.limits.maxVariants, bag);
    if (modifiers === undefined || variants === undefined) {
      return fail();
    }
    const rawVariants = own(clean, 'variants');
    if (!isJsonArray(rawVariants) || rawVariants.length !== variants.length) {
      this.invalid(bag, `A snapshot must list exactly ${variants.length} variants.`);
      return fail();
    }
    const values = new Map<string, ReadonlyMap<string, TokenValue>>();
    variants.forEach((variant, index) => {
      const raw = rawVariants[index];
      if (!isJsonObject(raw) || !this.sameInput(own(raw, 'input'), variant.input)) {
        this.invalid(bag, `Snapshot variant ${index} does not match the declared modifiers.`);
        return;
      }
      const tokens = this.readTokens(own(raw, 'tokens'), variant.id, bag);
      if (tokens !== undefined) {
        values.set(variant.id, tokens);
      }
    });
    if (bag.hasErrors) {
      return fail();
    }
    const theme = new Theme<TTokens>(THEME_TOKEN, {
      name,
      contract: this.contract,
      document: undefined,
      modifiers,
      variants,
      values,
      cssPrefix: this.cssPrefix,
      imageUrl: this.imageUrl,
      isFallback: false,
    });
    this.store(name, theme, options.protected === true);
    return { ok: true, theme, errors: [] };
  }

  private parse(text: string, bag: DiagnosticBag): { readonly value: unknown } | undefined {
    if (text.length > this.limits.maxBytes) {
      bag.error({ code: 'too-large', message: `The snapshot is larger than ${this.limits.maxBytes} characters.` });
      return undefined;
    }
    try {
      return { value: JSON.parse(text) as unknown };
    } catch {
      bag.error({ code: 'invalid-json', message: 'The snapshot is not valid JSON.' });
      return undefined;
    }
  }

  private readModifiers(value: JsonValue | undefined, bag: DiagnosticBag): readonly ThemeModifier[] | undefined {
    if (!isJsonArray(value) || value.length > MAX_MODIFIERS) {
      this.invalid(bag, `Snapshot "modifiers" must be an array of at most ${MAX_MODIFIERS} modifiers.`);
      return undefined;
    }
    const modifiers: ThemeModifier[] = [];
    for (const [index, item] of value.entries()) {
      const modifier = isJsonObject(item) ? this.readModifier(item, modifiers) : undefined;
      if (modifier === undefined) {
        this.invalid(bag, `Snapshot modifier ${index} is invalid.`);
        return undefined;
      }
      modifiers.push(modifier);
    }
    return modifiers;
  }

  private readModifier(item: Readonly<Record<string, JsonValue>>, existing: readonly ThemeModifier[]): ThemeModifier | undefined {
    const name = own(item, 'name');
    const contexts = own(item, 'contexts');
    const defaultContext = own(item, 'defaultContext');
    if (typeof name !== 'string' || !MODIFIER_NAME_PATTERN.test(name) || name === 'theme' || existing.some((m) => m.name === name)) {
      return undefined;
    }
    if (!isJsonArray(contexts) || contexts.length === 0) {
      return undefined;
    }
    const list = contexts.filter((context): context is string => typeof context === 'string' && CONTEXT_NAME_PATTERN.test(context));
    if (list.length !== contexts.length || new Set(list).size !== list.length || typeof defaultContext !== 'string' || !list.includes(defaultContext)) {
      return undefined;
    }
    return Object.freeze({ name, contexts: Object.freeze(list), defaultContext });
  }

  private sameInput(value: JsonValue | undefined, expected: Readonly<Record<string, string>>): boolean {
    if (!isJsonObject(value)) {
      return false;
    }
    const keys = Object.keys(value);
    return keys.length === Object.keys(expected).length && keys.every((key) => own(value, key) === expected[key]);
  }

  private readTokens(value: JsonValue | undefined, variant: string, bag: DiagnosticBag): ReadonlyMap<string, TokenValue> | undefined {
    if (!isJsonArray(value)) {
      this.invalid(bag, `Snapshot variant ${quote(variant)} needs a "tokens" array.`);
      return undefined;
    }
    const tokens = new Map<string, TokenValue>();
    let ok = true;
    for (const entry of value) {
      const [path, raw] = isJsonArray(entry) && entry.length === 2 ? entry : [undefined, undefined];
      if (typeof path !== 'string') {
        this.invalid(bag, `Snapshot variant ${quote(variant)} has a malformed token entry.`);
        return undefined;
      }
      const spec = this.contract.specOf(path);
      if (spec === undefined || tokens.has(path)) {
        ok = false;
        bag.error({ code: 'undeclared-token', message: `Token ${quote(path)} is not in the contract, or is repeated.`, tokenPath: path, variant });
        continue;
      }
      try {
        tokens.set(path, convertValue(spec, raw));
      } catch (error: unknown) {
        if (!(error instanceof ValueError)) {
          throw error;
        }
        ok = false;
        bag.error({ code: 'invalid-value', message: `Token ${quote(path)}: ${error.message}`, tokenPath: path, variant });
      }
    }
    for (const path of this.contract.paths) {
      if (!tokens.has(path)) {
        ok = false;
        bag.error({ code: 'missing-token', message: `Token ${quote(path)} is required by the contract but missing from the snapshot.`, tokenPath: path, variant });
      }
    }
    return ok ? tokens : undefined;
  }

  private invalid(bag: DiagnosticBag, message: string): void {
    bag.error({ code: 'invalid-snapshot', message });
  }
}
