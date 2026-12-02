import { formatNumber } from './format.js';

/** A validated angle in degrees, from 0 to 360 (DTCG `number`). Immutable. */
export class AngleValue {
  public readonly kind = 'angle';
  public readonly degrees: number;

  public constructor(degrees: number) {
    this.degrees = degrees;
    Object.freeze(this);
  }

  /** The DTCG `$value` form (a number of degrees). */
  public toJSON(): number {
    return this.degrees;
  }

  public toCss(): string {
    return `${formatNumber(this.degrees)}deg`;
  }
}
