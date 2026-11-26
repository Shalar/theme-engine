import type { ColorValue } from './ColorValue.js';
import type { DimensionValue } from './DimensionValue.js';

export interface ShadowLayer {
  readonly color: ColorValue;
  readonly offsetX: DimensionValue;
  readonly offsetY: DimensionValue;
  readonly blur: DimensionValue;
  readonly spread: DimensionValue;
  readonly inset: boolean;
}

/** A validated DTCG shadow with one or more layers (zero layers means `none`). Immutable. */
export class ShadowValue {
  public readonly kind = 'shadow';
  public readonly layers: readonly ShadowLayer[];

  public constructor(layers: readonly ShadowLayer[]) {
    this.layers = Object.freeze(layers.map((layer) => Object.freeze({ ...layer })));
    Object.freeze(this);
  }

  /** The DTCG `$value` form (an array of layers). */
  public toJSON(): readonly ShadowLayer[] {
    return this.layers;
  }

  public toCss(): string {
    if (this.layers.length === 0) {
      return 'none';
    }
    return this.layers
      .map((layer) =>
        [
          ...(layer.inset ? ['inset'] : []),
          layer.offsetX.toCss(),
          layer.offsetY.toCss(),
          layer.blur.toCss(),
          layer.spread.toCss(),
          layer.color.toCss(),
        ].join(' '),
      )
      .join(', ');
  }
}
