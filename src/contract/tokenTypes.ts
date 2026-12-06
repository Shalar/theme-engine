import type { AngleValue } from '../values/AngleValue.js';
import type { BorderValue } from '../values/BorderValue.js';
import type { ColorValue } from '../values/ColorValue.js';
import type { DimensionValue } from '../values/DimensionValue.js';
import type { GradientValue } from '../values/GradientValue.js';
import type { ImageSlot, ImageValue } from '../values/ImageValue.js';
import type { NumberValue } from '../values/NumberValue.js';
import type { PositionValue } from '../values/PositionValue.js';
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
/**
 * A choice from a list the app declares, such as a logo. Themes supply the ID; the app maps it to its own asset.
 * With `css`, `toCss` also writes the ID as a custom property (`--card-glass: frosted`), for CSS that can use it.
 */
export interface IdSpec<TId extends string = string> {
  readonly kind: 'id';
  readonly ids: readonly TId[];
  readonly css?: boolean;
}
/** A plain number from `min` to `max`, such as an opacity (DTCG `number`; CSS is unitless). */
export interface NumberSpec {
  readonly kind: 'number';
  readonly min: number;
  readonly max: number;
}
/** A position within a box, `"x% y%"` (DTCG `string`), such as a backdrop's focal point. */
export interface PositionSpec {
  readonly kind: 'position';
}

/** An angle in degrees, from 0 to 360 (DTCG `number`). */
export interface AngleSpec {
  readonly kind: 'angle';
}
/**
 * A DTCG gradient (colour stops). DTCG has no shape or angle, so the contract links the gradient to an
 * ID token (IDs `linear` and/or `radial`) and an angle token, which themes set like any other token.
 */
export interface GradientSpec {
  readonly kind: 'gradient';
  /** Path of an ID token whose IDs are `linear` and/or `radial`. */
  readonly shape: string;
  /** Path of an angle token (used by linear gradients). */
  readonly angle: string;
}
/** A bundled image (`backdrop` or `icon`). Themes set it to the slot name or `"none"` (DTCG `string`). */
export interface ImageSpec<TSlot extends ImageSlot = ImageSlot> {
  readonly kind: 'image';
  readonly slot: TSlot;
}

export type TokenSpec = ColorSpec | DimensionSpec | ShadowSpec | BorderSpec | TypographySpec | IdSpec | AngleSpec | GradientSpec | ImageSpec | NumberSpec | PositionSpec;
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
            : TSpec extends AngleSpec
              ? AngleValue
              : TSpec extends GradientSpec
                ? GradientValue
                : TSpec extends ImageSpec
                  ? ImageValue
                  : TSpec extends NumberSpec
                    ? NumberValue
                    : TSpec extends PositionSpec
                      ? PositionValue
                      : never;

export type TokenValue =
  | ColorValue
  | DimensionValue
  | ShadowValue
  | BorderValue
  | TypographyValue
  | AngleValue
  | GradientValue
  | ImageValue
  | NumberValue
  | PositionValue
  | string;

/** A map from dotted token path to the value type the app reads. */
export type TokenContract = Readonly<Record<string, TokenValue>>;

export type TokenPath<TTokens extends TokenContract> = keyof TTokens & string;

/**
 * Paths whose tokens become CSS custom properties (every kind except IDs, unless declared with `css`; images need
 * the `imageUrl` option). An ID declared with `css` is written but isn't listed here, so `cssVar` won't name it.
 */
export type CssTokenPath<TTokens extends TokenContract> = {
  [P in TokenPath<TTokens>]: TTokens[P] extends string ? never : P;
}[TokenPath<TTokens>];

export type ColorTokenPath<TTokens extends TokenContract> = {
  [P in TokenPath<TTokens>]: TTokens[P] extends ColorValue ? P : never;
}[TokenPath<TTokens>];

export type GradientTokenPath<TTokens extends TokenContract> = {
  [P in TokenPath<TTokens>]: TTokens[P] extends GradientValue ? P : never;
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
  angle: (): AngleSpec => Object.freeze({ kind: 'angle' }),
  /** `shape` and `angle` are the paths of the ID and angle tokens that complete this gradient. */
  gradient: (links: { readonly shape: string; readonly angle: string }): GradientSpec =>
    Object.freeze({ kind: 'gradient', shape: links.shape, angle: links.angle }),
  image: <const TSlot extends ImageSlot>(slot: TSlot): ImageSpec<TSlot> => Object.freeze({ kind: 'image', slot }),
  /** With `{ css: true }`, `toCss` also writes the chosen ID as a custom property. */
  id: <const TIds extends readonly [string, ...string[]]>(ids: TIds, options: { readonly css?: boolean } = {}): IdSpec<TIds[number]> =>
    Object.freeze(options.css === true ? { kind: 'id', ids: Object.freeze([...ids]), css: true } : { kind: 'id', ids: Object.freeze([...ids]) }),
  /** A plain number from `min` to `max` (both finite, `min` below `max`). */
  number: (range: { readonly min: number; readonly max: number }): NumberSpec => Object.freeze({ kind: 'number', min: range.min, max: range.max }),
  position: (): PositionSpec => Object.freeze({ kind: 'position' }),
});

/** The DTCG `$type` each kind maps to. */
export const DTCG_TYPE_OF: Readonly<Record<TokenKind, string>> = Object.freeze({
  color: 'color',
  dimension: 'dimension',
  shadow: 'shadow',
  border: 'border',
  typography: 'typography',
  id: 'string',
  angle: 'number',
  gradient: 'gradient',
  image: 'string',
  number: 'number',
  position: 'string',
});
