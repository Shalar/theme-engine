import { formatNumber } from './format.js';

export const DIMENSION_UNITS = ['px', 'rem', 'em'] as const;
export type DimensionUnit = (typeof DIMENSION_UNITS)[number];

/** A validated DTCG dimension. Immutable. */
export class DimensionValue {
  public readonly kind = 'dimension';
  public readonly value: number;
  public readonly unit: DimensionUnit;

  public constructor(value: number, unit: DimensionUnit) {
    this.value = value;
    this.unit = unit;
    Object.freeze(this);
  }

  /** The DTCG `$value` form. */
  public toJSON(): { readonly value: number; readonly unit: DimensionUnit } {
    return { value: this.value, unit: this.unit };
  }

  public toCss(): string {
    return `${formatNumber(this.value)}${this.unit}`;
  }
}
