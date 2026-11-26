import type { TokenSpec, TokenValue } from '../contract/tokenTypes.js';
import { BorderValue, STROKE_STYLES, type StrokeStyle } from './BorderValue.js';
import { COLOR_SPACES, ColorValue, type ColorComponent, type ColorSpace } from './ColorValue.js';
import { DIMENSION_UNITS, DimensionValue, type DimensionUnit } from './DimensionValue.js';
import { ShadowValue, type ShadowLayer } from './ShadowValue.js';
import { FONT_FAMILY_PATTERN, TypographyValue } from './TypographyValue.js';

/** Thrown inside conversion only; turned into a diagnostic by the caller. */
export class ValueError extends Error {}

const MAX_DIMENSION = 100_000;
type Range = readonly [number, number];
const COMPONENT_RANGES: Readonly<Record<ColorSpace, readonly [Range, Range, Range]>> = {
  srgb: [[0, 1], [0, 1], [0, 1]],
  'srgb-linear': [[0, 1], [0, 1], [0, 1]],
  'display-p3': [[0, 1], [0, 1], [0, 1]],
  hsl: [[0, 360], [0, 100], [0, 100]],
  hwb: [[0, 360], [0, 100], [0, 100]],
  oklab: [[0, 1], [-0.5, 0.5], [-0.5, 0.5]],
  oklch: [[0, 1], [0, 0.5], [0, 360]],
};

function record(value: unknown, what: string): Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ValueError(`Expected ${what} to be an object.`);
  }
  return value as Readonly<Record<string, unknown>>;
}

function field(object: Readonly<Record<string, unknown>>, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(object, key) ? object[key] : undefined;
}

function finite(value: unknown, what: string, range?: Range): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ValueError(`Expected ${what} to be a finite number.`);
  }
  if (range !== undefined && (value < range[0] || value > range[1])) {
    throw new ValueError(`Expected ${what} to be between ${range[0]} and ${range[1]}.`);
  }
  return value;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], what: string): T {
  const match = allowed.find((option) => option === value);
  if (match === undefined) {
    throw new ValueError(`Expected ${what} to be one of ${allowed.join(', ')}.`);
  }
  return match;
}

export function toColor(value: unknown): ColorValue {
  const object = record(value, 'a color');
  const space = oneOf(field(object, 'colorSpace'), COLOR_SPACES, 'the color space');
  const components = field(object, 'components');
  if (!Array.isArray(components) || components.length !== 3) {
    throw new ValueError('Expected a color to have exactly three components.');
  }
  const ranges = COMPONENT_RANGES[space];
  const parsed = components.map((component: unknown, index): ColorComponent =>
    component === 'none' ? 'none' : finite(component, `color component ${index + 1}`, ranges[index]),
  );
  const alphaRaw = field(object, 'alpha');
  const alpha = alphaRaw === undefined ? 1 : finite(alphaRaw, 'alpha', [0, 1]);
  return new ColorValue(space, [parsed[0] ?? 0, parsed[1] ?? 0, parsed[2] ?? 0], alpha);
}

export function toDimension(value: unknown, what = 'a dimension'): DimensionValue {
  const object = record(value, what);
  const unit: DimensionUnit = oneOf(field(object, 'unit'), DIMENSION_UNITS, `the unit of ${what}`);
  return new DimensionValue(finite(field(object, 'value'), `the value of ${what}`, [-MAX_DIMENSION, MAX_DIMENSION]), unit);
}

function toShadowLayer(value: unknown): ShadowLayer {
  const object = record(value, 'a shadow layer');
  const blur = toDimension(field(object, 'blur'), 'the shadow blur');
  if (blur.value < 0) {
    throw new ValueError('Expected the shadow blur to be zero or more.');
  }
  const inset = field(object, 'inset');
  if (inset !== undefined && typeof inset !== 'boolean') {
    throw new ValueError('Expected the shadow "inset" to be true or false.');
  }
  return {
    color: toColor(field(object, 'color')),
    offsetX: toDimension(field(object, 'offsetX'), 'the shadow offsetX'),
    offsetY: toDimension(field(object, 'offsetY'), 'the shadow offsetY'),
    blur,
    spread: toDimension(field(object, 'spread') ?? { value: 0, unit: 'px' }, 'the shadow spread'),
    inset: inset === true,
  };
}

export function toShadow(value: unknown): ShadowValue {
  const layers = Array.isArray(value) ? (value as readonly unknown[]) : [value];
  if (layers.length === 0 || layers.length > 8) {
    throw new ValueError('Expected a shadow to have between 1 and 8 layers.');
  }
  return new ShadowValue(layers.map(toShadowLayer));
}

export function toBorder(value: unknown): BorderValue {
  const object = record(value, 'a border');
  const style: StrokeStyle = oneOf(field(object, 'style'), STROKE_STYLES, 'the border style');
  const width = toDimension(field(object, 'width'), 'the border width');
  if (width.value < 0) {
    throw new ValueError('Expected the border width to be zero or more.');
  }
  return new BorderValue(toColor(field(object, 'color')), width, style);
}

const FONT_WEIGHT_NAMES: Readonly<Record<string, number>> = {
  thin: 100,
  hairline: 100,
  'extra-light': 200,
  'ultra-light': 200,
  light: 300,
  normal: 400,
  regular: 400,
  book: 400,
  medium: 500,
  'semi-bold': 600,
  'demi-bold': 600,
  bold: 700,
  'extra-bold': 800,
  'ultra-bold': 800,
  black: 900,
  heavy: 900,
  'extra-black': 950,
  'ultra-black': 950,
};

export function toTypography(value: unknown): TypographyValue {
  const object = record(value, 'a typography value');
  const familyRaw = field(object, 'fontFamily');
  const families = Array.isArray(familyRaw) ? (familyRaw as readonly unknown[]) : [familyRaw];
  if (families.length === 0 || families.length > 8) {
    throw new ValueError('Expected between 1 and 8 font families.');
  }
  const fontFamily = families.map((family) => {
    if (typeof family !== 'string' || !FONT_FAMILY_PATTERN.test(family)) {
      throw new ValueError('Expected font family names of letters, digits, spaces, "_" and "-".');
    }
    return family;
  });
  const weightRaw = field(object, 'fontWeight');
  const fontWeight =
    typeof weightRaw === 'string' && weightRaw in FONT_WEIGHT_NAMES
      ? (FONT_WEIGHT_NAMES[weightRaw] ?? 400)
      : finite(weightRaw, 'the font weight', [1, 1000]);
  const lineHeightRaw = field(object, 'lineHeight');
  const lineHeight =
    typeof lineHeightRaw === 'number' ? finite(lineHeightRaw, 'the line height', [0, 100]) : toDimension(lineHeightRaw, 'the line height');
  const spacingRaw = field(object, 'letterSpacing');
  return new TypographyValue(
    fontFamily,
    toDimension(field(object, 'fontSize'), 'the font size'),
    fontWeight,
    lineHeight,
    spacingRaw === undefined ? new DimensionValue(0, 'px') : toDimension(spacingRaw, 'the letter spacing'),
  );
}

export function toId(value: unknown, ids: readonly string[]): string {
  if (typeof value !== 'string' || !ids.includes(value)) {
    throw new ValueError(`Expected one of the declared IDs: ${ids.join(', ')}.`);
  }
  return value;
}

/** Converts a parsed token value to the value type its spec declares. */
export function convertValue(spec: TokenSpec, value: unknown): TokenValue {
  switch (spec.kind) {
    case 'color':
      return toColor(value);
    case 'dimension':
      return toDimension(value);
    case 'shadow':
      return toShadow(value);
    case 'border':
      return toBorder(value);
    case 'typography':
      return toTypography(value);
    case 'id':
      return toId(value, spec.ids);
  }
}
