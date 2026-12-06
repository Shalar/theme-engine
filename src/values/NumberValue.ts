import { formatNumber } from './format.js';

/** A validated plain number within the range its contract token declares (DTCG `number`). Immutable. */
export class NumberValue {
  public readonly kind = 'number';
  public readonly value: number;

  public constructor(value: number) {
    if (!Number.isFinite(value)) {
      throw new TypeError('A number token needs a finite number.');
    }
    this.value = value;
    Object.freeze(this);
  }

  /** The DTCG `$value` form. */
  public toJSON(): number {
    return this.value;
  }

  /** A unitless CSS number, without exponent notation and at most 4 decimals (`0.85`). */
  public toCss(): string {
    return formatNumber(this.value);
  }
}
