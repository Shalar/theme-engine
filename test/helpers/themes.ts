import sunset from '../fixtures/sunset.json' with { type: 'json' };

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** A fresh deep copy of the complete plain-format sunset theme, safe to mutate. */
export function sunsetTheme(): Record<string, Json> {
  const copy: Record<string, Json> = structuredClone(sunset);
  return copy;
}

/** Deep-merges `patch` into a copy of `base` (objects only; arrays and values replace). */
export function merged(base: Record<string, Json>, patch: Record<string, Json>): Record<string, Json> {
  const out = structuredClone(base);
  for (const [key, value] of Object.entries(patch)) {
    const current = out[key];
    out[key] =
      typeof value === 'object' && value !== null && !Array.isArray(value) && typeof current === 'object' && current !== null && !Array.isArray(current)
        ? merged(current, value)
        : value;
  }
  return out;
}

export const srgb = (r: number, g: number, b: number, alpha = 1): Json => ({ colorSpace: 'srgb', components: [r, g, b], alpha });
