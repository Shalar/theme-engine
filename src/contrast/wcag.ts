import type { ColorValue } from '../values/ColorValue.js';
import { relativeLuminance, type Rgb } from '../values/colorMath.js';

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
