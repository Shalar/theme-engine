import type { ColorComponent, ColorSpace } from './ColorValue.js';

export type Rgb = readonly [number, number, number];

function component(value: ColorComponent): number {
  return value === 'none' ? 0 : value;
}

function decodeGamma(channel: number): number {
  const sign = channel < 0 ? -1 : 1;
  const abs = Math.abs(channel);
  return abs <= 0.04045 ? channel / 12.92 : sign * ((abs + 0.055) / 1.055) ** 2.4;
}

function encodeGamma(channel: number): number {
  const sign = channel < 0 ? -1 : 1;
  const abs = Math.abs(channel);
  return abs <= 0.0031308 ? channel * 12.92 : sign * (1.055 * abs ** (1 / 2.4) - 0.055);
}

function hslToSrgb(hue: number, saturation: number, lightness: number): Rgb {
  const s = saturation / 100;
  const l = lightness / 100;
  const f = (n: number): number => {
    const k = (n + hue / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)];
}

function hwbToSrgb(hue: number, whiteness: number, blackness: number): Rgb {
  const w = whiteness / 100;
  const b = blackness / 100;
  if (w + b >= 1) {
    const grey = w / (w + b);
    return [grey, grey, grey];
  }
  const [r, g, bl] = hslToSrgb(hue, 100, 50);
  const scale = 1 - w - b;
  return [r * scale + w, g * scale + w, bl * scale + w];
}

function oklabToLinearSrgb(lightness: number, a: number, b: number): Rgb {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

function linearP3ToLinearSrgb(r: number, g: number, b: number): Rgb {
  return [
    1.2249401762 * r - 0.2249401762 * g,
    -0.0420569547 * r + 1.0420569547 * g,
    -0.0196375546 * r - 0.0786360456 * g + 1.0982736002 * b,
  ];
}

/** Converts any supported color to linear-light sRGB (not gamut-clamped). */
export function toLinearSrgb(space: ColorSpace, components: readonly [ColorComponent, ColorComponent, ColorComponent]): Rgb {
  const [c0, c1, c2] = [component(components[0]), component(components[1]), component(components[2])];
  switch (space) {
    case 'srgb':
      return [decodeGamma(c0), decodeGamma(c1), decodeGamma(c2)];
    case 'srgb-linear':
      return [c0, c1, c2];
    case 'hsl': {
      const [r, g, b] = hslToSrgb(c0, c1, c2);
      return [decodeGamma(r), decodeGamma(g), decodeGamma(b)];
    }
    case 'hwb': {
      const [r, g, b] = hwbToSrgb(c0, c1, c2);
      return [decodeGamma(r), decodeGamma(g), decodeGamma(b)];
    }
    case 'oklab':
      return oklabToLinearSrgb(c0, c1, c2);
    case 'oklch': {
      const radians = (c2 * Math.PI) / 180;
      return oklabToLinearSrgb(c0, c1 * Math.cos(radians), c1 * Math.sin(radians));
    }
    case 'display-p3':
      return linearP3ToLinearSrgb(decodeGamma(c0), decodeGamma(c1), decodeGamma(c2));
  }
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Gamut-clamped, gamma-encoded sRGB channels in 0..1. */
export function toSrgb(space: ColorSpace, components: readonly [ColorComponent, ColorComponent, ColorComponent]): Rgb {
  const [r, g, b] = toLinearSrgb(space, components);
  return [clamp01(encodeGamma(r)), clamp01(encodeGamma(g)), clamp01(encodeGamma(b))];
}

/** WCAG 2 relative luminance of gamma-encoded sRGB channels in 0..1. */
export function relativeLuminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map(decodeGamma) as unknown as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
