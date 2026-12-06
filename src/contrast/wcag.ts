import { ColorValue } from '../values/ColorValue.js';
import { relativeLuminance, type Rgb } from '../values/colorMath.js';

/**
 * `top` drawn over `bottom`, in gamma-encoded sRGB as browsers composite. `bottom` is treated as opaque, so the
 * result is opaque: lay a translucent colour over what it sits on, then over what that sits on, and so on.
 */
export function compositeColor(top: ColorValue, bottom: ColorValue): ColorValue {
  const t = top.toSrgb();
  const b = bottom.toSrgb();
  const a = top.alpha;
  return new ColorValue('srgb', [t[0] * a + b[0] * (1 - a), t[1] * a + b[1] * (1 - a), t[2] * a + b[2] * (1 - a)]);
}

/**
 * The mean of colours in gamma-encoded sRGB, ignoring their alpha: roughly what a wide blur leaves of a gradient
 * or image (for frosted glass, say). Throws for an empty list.
 */
export function averageColor(colors: readonly ColorValue[]): ColorValue {
  if (colors.length === 0) {
    throw new TypeError('averageColor needs at least one colour.');
  }
  const channels = colors.map((color) => color.toSrgb());
  const mean = (index: 0 | 1 | 2): number => channels.reduce((sum, channel) => sum + channel[index], 0) / channels.length;
  return new ColorValue('srgb', [mean(0), mean(1), mean(2)]);
}

/**
 * WCAG 2 contrast ratio. A translucent foreground is composited over the background first; the
 * background's own alpha is ignored (it is treated as opaque).
 */
export function contrastRatio(foreground: ColorValue, background: ColorValue): number {
  const bg = background.toSrgb();
  const fg = foreground.toSrgb();
  const a = foreground.alpha;
  const composited: Rgb = [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a)];
  const l1 = relativeLuminance(composited);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
