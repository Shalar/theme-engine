import type { ThemeContract } from '../contract/ThemeContract.js';
import type { CssTokenPath, ResolvedTokens, TokenContract, TokenPath, TokenSpec, TokenValue } from '../contract/tokenTypes.js';
import { assertSelector, cssVariableName, declarationsFor, narrowBackdropDeclarations, writeRule, type ImageUrlBuilder } from '../css/CssWriter.js';
import { UnknownTokenError } from '../errors/errors.js';
import type { ThemeDocument } from '../parse/ThemeDocument.js';

/** Modifier values that select a variant, such as `{ mode: 'dark' }`. Unknown or missing values use the default. */
export type ThemeInput = Readonly<Record<string, string | undefined>>;

export interface ThemeVariant {
  /** `default` when the theme has no modifiers, otherwise e.g. `mode=dark` or `mode=dark,contrast=high`. */
  readonly id: string;
  readonly input: Readonly<Record<string, string>>;
  readonly isDefault: boolean;
}

/** A modifier such as `mode`, with its contexts such as `light` and `dark`. */
export interface ThemeModifier {
  readonly name: string;
  readonly contexts: readonly string[];
  readonly defaultContext: string;
}

export interface CssOutputOptions {
  /**
   * Builds the selector for each variant. Defaults to `[data-theme="<name>"]` plus one
   * `[data-<modifier>="<context>"]` per modifier, and the default variant is also written under
   * `[data-theme="<name>"]` alone.
   */
  readonly selector?: (variant: ThemeVariant, themeName: string) => string;
}

/** Plain-JSON form of a validated theme, for sending to clients that use `ThemeRuntime`. */
export interface ThemeSnapshot {
  readonly format: 'theme-engine-snapshot';
  readonly version: 1;
  readonly name: string;
  readonly modifiers: readonly ThemeModifier[];
  readonly variants: readonly {
    readonly input: Readonly<Record<string, string>>;
    /** `[path, value]` pairs, sorted by path. Values use the DTCG `$value` forms. */
    readonly tokens: readonly (readonly [string, unknown])[];
  }[];
}

/** Only code holding this token can create themes, so every Theme has passed validation. */
export const THEME_TOKEN: unique symbol = Symbol('Theme');

export interface ThemeInit<TTokens extends TokenContract> {
  readonly name: string;
  readonly contract: ThemeContract<TTokens>;
  readonly document: ThemeDocument | undefined;
  readonly modifiers: readonly ThemeModifier[];
  readonly variants: readonly ThemeVariant[];
  readonly values: ReadonlyMap<string, ReadonlyMap<string, TokenValue>>;
  readonly cssPrefix: string | undefined;
  readonly imageUrl: ImageUrlBuilder | undefined;
  readonly isFallback: boolean;
}

/** A loaded, validated theme. Immutable; all lookups are synchronous reads from memory. */
export class Theme<TTokens extends TokenContract> {
  readonly #init: ThemeInit<TTokens>;
  readonly #resolved: ReadonlyMap<string, ResolvedTokens<TTokens>>;
  readonly #defaultVariant: ThemeVariant;

  /** Themes are created by `ThemeEngine.load` and `ThemeRuntime.loadSnapshot`; the token is not exported. */
  public constructor(token: typeof THEME_TOKEN, init: ThemeInit<TTokens>) {
    const defaultVariant = init.variants.find((variant) => variant.isDefault);
    if (token !== THEME_TOKEN || defaultVariant === undefined) {
      throw new TypeError('Themes are created by ThemeEngine.load or ThemeRuntime.loadSnapshot.');
    }
    this.#init = init;
    this.#defaultVariant = defaultVariant;
    const resolved = new Map<string, ResolvedTokens<TTokens>>();
    for (const [id, values] of init.values) {
      const record: Record<string, TokenValue> = Object.create(null) as Record<string, TokenValue>;
      for (const [path, value] of values) {
        record[path] = value;
      }
      resolved.set(id, Object.freeze(record) as ResolvedTokens<TTokens>);
    }
    this.#resolved = resolved;
    Object.freeze(this);
  }

  public get name(): string {
    return this.#init.name;
  }

  public get variants(): readonly ThemeVariant[] {
    return this.#init.variants;
  }

  public get modifiers(): readonly ThemeModifier[] {
    return this.#init.modifiers;
  }

  /** @internal */
  public get document(): ThemeDocument | undefined {
    return this.#init.document;
  }

  /** @internal */
  public get isFallback(): boolean {
    return this.#init.isFallback;
  }

  /** Picks the variant for an input. */
  public variant(input: ThemeInput = {}): ThemeVariant {
    if (this.#init.modifiers.length === 0) {
      return this.#defaultVariant;
    }
    const id = this.#init.modifiers
      .map((modifier) => {
        const requested = Object.prototype.hasOwnProperty.call(input, modifier.name) ? input[modifier.name] : undefined;
        const context = requested !== undefined && modifier.contexts.includes(requested) ? requested : modifier.defaultContext;
        return `${modifier.name}=${context}`;
      })
      .join(',');
    return this.#init.variants.find((variant) => variant.id === id) ?? this.#defaultVariant;
  }

  /** Every token's value for one variant. */
  public resolve(input: ThemeInput = {}): ResolvedTokens<TTokens> {
    const resolved = this.#resolved.get(this.variant(input).id);
    if (resolved === undefined) {
      throw new Error('Variant values are missing.');
    }
    return resolved;
  }

  /** One token's value. Throws `UnknownTokenError` for paths outside the contract (untyped callers only). */
  public get<TPath extends TokenPath<TTokens>>(path: TPath, input: ThemeInput = {}): TTokens[TPath] {
    const resolved = this.resolve(input);
    if (!this.#init.contract.has(path)) {
      throw new UnknownTokenError(path);
    }
    return resolved[path];
  }

  /** The `var(--…)` reference for a token, matching the names `toCss` writes. */
  public cssVar(path: CssTokenPath<TTokens>): string {
    if (!this.#init.contract.has(path)) {
      throw new UnknownTokenError(path);
    }
    return `var(${cssVariableName(path, this.#init.cssPrefix)})`;
  }

  /**
   * Custom property declarations for every variant (plus `color-scheme` when the contract names a
   * color scheme token, and the backdrop properties when it sets `backdrop`). Does not touch the DOM.
   * Output is deterministic. Throws `ThemeConfigError` if the app's `imageUrl` returns an unsafe URL.
   */
  public toCss(options: CssOutputOptions = {}): string {
    const rules: string[] = [];
    const selectorFor = options.selector;
    if (selectorFor === undefined && this.#init.isFallback) {
      return this.rule(':root', this.#defaultVariant);
    }
    const themeSelector = `[data-theme="${this.name}"]`;
    if (selectorFor === undefined) {
      rules.push(this.rule(themeSelector, this.#defaultVariant));
      if (this.#init.modifiers.length === 0) {
        return rules.join('\n');
      }
    }
    for (const variant of this.variants) {
      const selector =
        selectorFor?.(variant, this.name) ??
        themeSelector + Object.entries(variant.input).map(([modifier, context]) => `[data-${modifier}="${context}"]`).join('');
      assertSelector(selector);
      rules.push(this.rule(selector, variant));
    }
    return rules.join('\n');
  }

  /** Plain JSON for `ThemeRuntime.loadSnapshot`. The runtime validates it again on load. */
  public toSnapshot(): ThemeSnapshot {
    const snapshot: ThemeSnapshot = {
      format: 'theme-engine-snapshot',
      version: 1,
      name: this.name,
      modifiers: this.modifiers,
      variants: this.variants.map((variant) => ({
        input: variant.input,
        tokens: [...this.valuesOf(variant)].sort(([a], [b]) => (a < b ? -1 : 1)),
      })),
    };
    return JSON.parse(JSON.stringify(snapshot)) as ThemeSnapshot;
  }

  private rule(selector: string, variant: ThemeVariant): string {
    const values = this.valuesOf(variant);
    const contract = this.#init.contract;
    const context = {
      prefix: this.#init.cssPrefix,
      specOf: (path: string): TokenSpec | undefined => contract.specOf(path),
      imageUrl: this.#init.imageUrl,
      backdrop: contract.backdrop,
    };
    const declarations = declarationsFor(values, context);
    const schemePath = this.#init.contract.colorScheme;
    const scheme = schemePath === undefined ? undefined : values.get(schemePath);
    const rule = writeRule(selector, typeof scheme === 'string' ? [['color-scheme', scheme], ...declarations] : declarations);
    // A narrow backdrop replaces the backdrop on narrow screens, in a media query after the variant's rule.
    const narrow = narrowBackdropDeclarations(values, context);
    return narrow === undefined || contract.backdrop === undefined
      ? rule
      : `${rule}@media (max-width: ${String(contract.backdrop.narrowWidth)}px) {\n${writeRule(selector, narrow)}}\n`;
  }

  private valuesOf(variant: ThemeVariant): ReadonlyMap<string, TokenValue> {
    const values = this.#init.values.get(variant.id);
    if (values === undefined) {
      throw new Error('Variant values are missing.');
    }
    return values;
  }
}
