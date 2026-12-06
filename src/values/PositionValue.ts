import { formatNumber } from './format.js';

/** A position as `x% y%` (each 0 to 100), such as the part of a backdrop that stays in view when it's cropped. */
export const POSITION_PATTERN = /^(\d{1,3}(?:\.\d{1,2})?)% (\d{1,3}(?:\.\d{1,2})?)%$/;

/**
 * A validated position within a box, in percent from the left and from the top (DTCG `string`, `"70% 30%"`).
 * `50% 50%` is the centre. Immutable.
 */
export class PositionValue {
  public readonly kind = 'position';
  public readonly x: number;
  public readonly y: number;

  public constructor(x: number, y: number) {
    if (![x, y].every((value) => Number.isFinite(value) && value >= 0 && value <= 100)) {
      throw new TypeError('A position needs x and y from 0 to 100 percent.');
    }
    this.x = x;
    this.y = y;
    Object.freeze(this);
  }

  /** The DTCG `$value` form, `"x% y%"`. */
  public toJSON(): string {
    return this.toCss();
  }

  public toCss(): string {
    return `${formatNumber(this.x)}% ${formatNumber(this.y)}%`;
  }
}

export const CENTER = new PositionValue(50, 50);
