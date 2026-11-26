import { relativeLuminance, toSrgb, type Rgb } from './colorMath.js';
import { formatNumber } from './format.js';

export const COLOR_SPACES = ['srgb', 'srgb-linear', 'display-p3', 'hsl', 'hwb', 'oklab', 'oklch'] as const;
export type ColorSpace = (typeof COLOR_SPACES)[number];
export type ColorComponent = number | 'none';
export type ColorComponents = readonly [ColorComponent, ColorComponent, ColorComponent];

/** A validated DTCG color. Immutable. */
export class ColorValue {
  public readonly kind = 'color';
  public readonly colorSpace: ColorSpace;
  public readonly components: ColorComponents;
  public readonly alpha: number;

  public constructor(colorSpace: ColorSpace, components: ColorComponents, alpha = 1) {
    this.colorSpace = colorSpace;
    this.components = Object.freeze([components[0], components[1], components[2]] as const);
    this.alpha = alpha;
    Object.freeze(this);
  }

  /** Gamma-encoded sRGB channels in 0..1, clamped to the sRGB gamut. */
  public toSrgb(): Rgb {
    return toSrgb(this.colorSpace, this.components);
  }

  /** `#rrggbb`, or `#rrggbbaa` when not opaque. Out-of-gamut colors are clamped. */
  public toHex(): string {
    const channels = [...this.toSrgb(), ...(this.alpha < 1 ? [this.alpha] : [])];
    return `#${channels.map((channel) => Math.round(channel * 255).toString(16).padStart(2, '0')).join('')}`;
  }

  /** WCAG 2 relative luminance of the clamped sRGB color, ignoring alpha. */
  public luminance(): number {
    return relativeLuminance(this.toSrgb());
  }

  /** The DTCG `$value` form. */
  public toJSON(): { readonly colorSpace: ColorSpace; readonly components: ColorComponents; readonly alpha: number } {
    return { colorSpace: this.colorSpace, components: this.components, alpha: this.alpha };
  }

  public toCss(): string {
    const [c0, c1, c2] = this.components;
    const n = (value: ColorComponent, scale = 1): string => (value === 'none' ? 'none' : formatNumber(value * scale));
    const p = (value: ColorComponent): string => (value === 'none' ? 'none' : `${formatNumber(value)}%`);
    const alpha = this.alpha < 1 ? ` / ${formatNumber(this.alpha)}` : '';
    switch (this.colorSpace) {
      case 'srgb':
        return `rgb(${n(c0, 255)} ${n(c1, 255)} ${n(c2, 255)}${alpha})`;
      case 'srgb-linear':
      case 'display-p3':
        return `color(${this.colorSpace} ${n(c0)} ${n(c1)} ${n(c2)}${alpha})`;
      case 'hsl':
        return `hsl(${n(c0)} ${p(c1)} ${p(c2)}${alpha})`;
      case 'hwb':
        return `hwb(${n(c0)} ${p(c1)} ${p(c2)}${alpha})`;
      case 'oklab':
        return `oklab(${n(c0)} ${n(c1)} ${n(c2)}${alpha})`;
      case 'oklch':
        return `oklch(${n(c0)} ${n(c1)} ${n(c2)}${alpha})`;
    }
  }
}
