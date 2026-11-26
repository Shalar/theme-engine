/** Formats a finite number for CSS without exponent notation, trimmed to at most 4 decimals. */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) {
    throw new RangeError('Cannot format a non-finite number as CSS.');
  }
  const fixed = value.toFixed(4);
  const trimmed = fixed.includes('.') ? fixed.replace(/0+$/, '').replace(/\.$/, '') : fixed;
  return trimmed === '-0' ? '0' : trimmed;
}
