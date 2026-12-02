import type { AngleValue } from './AngleValue.js';
import type { ColorValue } from './ColorValue.js';
import { formatNumber } from './format.js';

export const GRADIENT_SHAPES = ['linear', 'radial'] as const;
export type GradientShape = (typeof GRADIENT_SHAPES)[number];

export interface GradientStop {
  readonly color: ColorValue;
  /** From 0 to 1; never lower than the previous stop's. */
  readonly position: number;
}

/**
 * A validated DTCG gradient: 2 to 16 colour stops. DTCG has no shape or angle, so those come from
 * the ID and angle tokens the contract links to the gradient token. Immutable.
 */
export class GradientValue {
  public readonly kind = 'gradient';
  public readonly stops: readonly GradientStop[];

  public constructor(stops: readonly GradientStop[]) {
    this.stops = Object.freeze(stops.map((stop) => Object.freeze({ color: stop.color, position: stop.position })));
    Object.freeze(this);
  }

  /** The DTCG `$value` form (an array of stops). */
  public toJSON(): readonly GradientStop[] {
    return this.stops;
  }

  /** The colour stop list alone, e.g. `rgb(0 0 0) 0%, rgb(255 255 255) 100%`. */
  public toCssStops(): string {
    return this.stops.map((stop) => `${stop.color.toCss()} ${formatNumber(stop.position * 100)}%`).join(', ');
  }

  /** A CSS image: `linear-gradient(<angle>, …)` or `radial-gradient(…)`. Linear defaults to 180deg (top to bottom). */
  public toCss(shape: GradientShape = 'linear', angle?: AngleValue): string {
    return shape === 'radial'
      ? `radial-gradient(${this.toCssStops()})`
      : `linear-gradient(${angle?.toCss() ?? '180deg'}, ${this.toCssStops()})`;
  }
}
