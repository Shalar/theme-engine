import type { DimensionValue } from './DimensionValue.js';
import { formatNumber } from './format.js';

export const GENERIC_FONT_FAMILIES = [
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'math',
] as const;

/** Font family names a theme may use: letters, digits, spaces, `_` and `-`. */
export const FONT_FAMILY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,63}$/;

/** A validated DTCG typography value. Font files are the app's concern; this only names families. Immutable. */
export class TypographyValue {
  public readonly kind = 'typography';
  public readonly fontFamily: readonly string[];
  public readonly fontSize: DimensionValue;
  public readonly fontWeight: number;
  /** Unitless multiplier, or a dimension. */
  public readonly lineHeight: number | DimensionValue;
  public readonly letterSpacing: DimensionValue;

  public constructor(
    fontFamily: readonly string[],
    fontSize: DimensionValue,
    fontWeight: number,
    lineHeight: number | DimensionValue,
    letterSpacing: DimensionValue,
  ) {
    this.fontFamily = Object.freeze([...fontFamily]);
    this.fontSize = fontSize;
    this.fontWeight = fontWeight;
    this.lineHeight = lineHeight;
    this.letterSpacing = letterSpacing;
    Object.freeze(this);
  }

  /** The DTCG `$value` form. */
  public toJSON(): {
    readonly fontFamily: readonly string[];
    readonly fontSize: DimensionValue;
    readonly fontWeight: number;
    readonly lineHeight: number | DimensionValue;
    readonly letterSpacing: DimensionValue;
  } {
    return {
      fontFamily: this.fontFamily,
      fontSize: this.fontSize,
      fontWeight: this.fontWeight,
      lineHeight: this.lineHeight,
      letterSpacing: this.letterSpacing,
    };
  }

  /** The `font` shorthand. Letter spacing is not part of it; see `toCssLetterSpacing`. */
  public toCss(): string {
    const lineHeight = typeof this.lineHeight === 'number' ? formatNumber(this.lineHeight) : this.lineHeight.toCss();
    return `${formatNumber(this.fontWeight)} ${this.fontSize.toCss()}/${lineHeight} ${this.familyCss()}`;
  }

  public toCssLetterSpacing(): string {
    return this.letterSpacing.toCss();
  }

  private familyCss(): string {
    const generics: readonly string[] = GENERIC_FONT_FAMILIES;
    return this.fontFamily.map((family) => (generics.includes(family) ? family : `"${family}"`)).join(', ');
  }
}
