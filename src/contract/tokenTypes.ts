import type { BorderValue } from '../values/BorderValue.js';
import type { ColorValue } from '../values/ColorValue.js';
import type { DimensionValue } from '../values/DimensionValue.js';
import type { ShadowValue } from '../values/ShadowValue.js';
import type { TypographyValue } from '../values/TypographyValue.js';

export interface ColorSpec {
  readonly kind: 'color';
}
export interface DimensionSpec {
  readonly kind: 'dimension';
}
export interface ShadowSpec {
  readonly kind: 'shadow';
}
export interface BorderSpec {
  readonly kind: 'border';
}
export interface TypographySpec {
  readonly kind: 'typography';
}
/** A choice from a list the app declares, such as a logo. Themes supply the ID; the app maps it to its own asset. */
export interface IdSpec<TId extends string = string> {
  readonly kind: 'id';
  readonly ids: readonly TId[];
}

export type TokenSpec = ColorSpec | DimensionSpec | ShadowSpec | BorderSpec | TypographySpec | IdSpec;
export type TokenKind = TokenSpec['kind'];

/** Runtime value of a token of the given spec. */
export type SpecValue<TSpec extends TokenSpec> = TSpec extends ColorSpec
  ? ColorValue
  : TSpec extends DimensionSpec
    ? DimensionValue
    : TSpec extends ShadowSpec
      ? ShadowValue
      : TSpec extends BorderSpec
        ? BorderValue
        : TSpec extends TypographySpec
          ? TypographyValue
          : TSpec extends IdSpec<infer TId>
            ? TId
            : never;

export type TokenValue = ColorValue | DimensionValue | ShadowValue | BorderValue | TypographyValue | string;

/** A map from dotted token path to the value type the app reads. */
export type TokenContract = Readonly<Record<string, TokenValue>>;

export type TokenPath<TTokens extends TokenContract> = keyof TTokens & string;

/** Paths whose tokens become CSS custom properties (every kind except IDs). */
export type CssTokenPath<TTokens extends TokenContract> = {
  [P in TokenPath<TTokens>]: TTokens[P] extends string ? never : P;
}[TokenPath<TTokens>];

export type ColorTokenPath<TTokens extends TokenContract> = {
  [P in TokenPath<TTokens>]: TTokens[P] extends ColorValue ? P : never;
}[TokenPath<TTokens>];

export type ResolvedTokens<TTokens extends TokenContract> = { readonly [P in TokenPath<TTokens>]: TTokens[P] };

export type TokenSelection<TTokens extends TokenContract, TPaths extends readonly TokenPath<TTokens>[]> = {
  readonly [P in TPaths[number]]: TTokens[P];
};

/** Builders for contract entries. */
export const token = Object.freeze({
  color: (): ColorSpec => Object.freeze({ kind: 'color' }),
  dimension: (): DimensionSpec => Object.freeze({ kind: 'dimension' }),
  shadow: (): ShadowSpec => Object.freeze({ kind: 'shadow' }),
  border: (): BorderSpec => Object.freeze({ kind: 'border' }),
  typography: (): TypographySpec => Object.freeze({ kind: 'typography' }),
  id: <const TIds extends readonly [string, ...string[]]>(ids: TIds): IdSpec<TIds[number]> =>
    Object.freeze({ kind: 'id', ids: Object.freeze([...ids]) }),
});

/** The DTCG `$type` each kind maps to. */
export const DTCG_TYPE_OF: Readonly<Record<TokenKind, string>> = Object.freeze({
  color: 'color',
  dimension: 'dimension',
  shadow: 'shadow',
  border: 'border',
  typography: 'typography',
  id: 'string',
});
