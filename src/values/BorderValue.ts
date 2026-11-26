import type { ColorValue } from './ColorValue.js';
import type { DimensionValue } from './DimensionValue.js';

export const STROKE_STYLES = ['solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'outset', 'inset'] as const;
export type StrokeStyle = (typeof STROKE_STYLES)[number];

/** A validated DTCG border. Only keyword stroke styles are supported. Immutable. */
export class BorderValue {
  public readonly kind = 'border';
  public readonly color: ColorValue;
  public readonly width: DimensionValue;
  public readonly style: StrokeStyle;

  public constructor(color: ColorValue, width: DimensionValue, style: StrokeStyle) {
    this.color = color;
    this.width = width;
    this.style = style;
    Object.freeze(this);
  }

  /** The DTCG `$value` form. */
  public toJSON(): { readonly color: ColorValue; readonly width: DimensionValue; readonly style: StrokeStyle } {
    return { color: this.color, width: this.width, style: this.style };
  }

  public toCss(): string {
    return `${this.width.toCss()} ${this.style} ${this.color.toCss()}`;
  }
}
