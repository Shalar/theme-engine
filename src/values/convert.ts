import type { TokenSpec, TokenValue } from '../contract/tokenTypes.js';
import { AngleValue } from './AngleValue.js';
import { BorderValue, STROKE_STYLES, type StrokeStyle } from './BorderValue.js';
import { COLOR_SPACES, ColorValue, type ColorComponent, type ColorSpace } from './ColorValue.js';
import { DIMENSION_UNITS, DimensionValue, type DimensionUnit } from './DimensionValue.js';
import { GradientValue, type GradientStop } from './GradientValue.js';
import { IMAGE_MODES, IMAGE_OWNER_PATTERN, imageFile, ImageValue, NO_IMAGE, type ImageSlot } from './ImageValue.js';
import { NumberValue } from './NumberValue.js';
import { POSITION_PATTERN, PositionValue } from './PositionValue.js';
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

export function toNumber(value: unknown, min: number, max: number): NumberValue {
  return new NumberValue(finite(value, 'a number', [min, max]));
}

export function toPosition(value: unknown): PositionValue {
  const match = typeof value === 'string' ? POSITION_PATTERN.exec(value) : null;
  const x = match === null ? NaN : Number(match[1]);
  const y = match === null ? NaN : Number(match[2]);
  if (!(x <= 100 && y <= 100)) {
    throw new ValueError('Expected a position like "50% 50%": percent from the left, then from the top, each 0 to 100.');
  }
  return new PositionValue(x, y);
}

export function toAngle(value: unknown): AngleValue {
  return new AngleValue(finite(value, 'an angle', [0, 360]));
}

export const MAX_GRADIENT_STOPS = 16;

export function toGradient(value: unknown): GradientValue {
  if (!Array.isArray(value) || value.length < 2 || value.length > MAX_GRADIENT_STOPS) {
    throw new ValueError(`Expected a gradient to have between 2 and ${MAX_GRADIENT_STOPS} stops.`);
  }
  let previous = 0;
  const stops = (value as readonly unknown[]).map((raw, index): GradientStop => {
    const stop = record(raw, `gradient stop ${index + 1}`);
    const position = finite(field(stop, 'position'), `the position of gradient stop ${index + 1}`, [0, 1]);
    if (position < previous) {
      throw new ValueError(`Expected gradient stop ${index + 1} not to come before the previous stop.`);
    }
    previous = position;
    return { color: toColor(field(stop, 'color')), position };
  });
  return new GradientValue(stops);
}

/**
 * A theme document sets an image token to its slot name (`"backdrop"`), its slot name for one mode
 * (`"backdrop-light"`, `"backdrop-dark"`) or `"none"`; `owner` is the theme that supplied it. A
 * snapshot carries `{ slot, owner }` instead, with `mode` for a per-mode image.
 */
export function toImage(value: unknown, slot: ImageSlot, owner: string | undefined): ImageValue {
  if (value === 'none') {
    return NO_IMAGE;
  }
  const choices = [null, ...IMAGE_MODES].map((mode) => ({ mode, file: imageFile(slot, mode) }));
  const chosen = choices.find((choice) => choice.file === value);
  if (chosen !== undefined) {
    if (owner === undefined || !IMAGE_OWNER_PATTERN.test(owner)) {
      throw new ValueError('Only themes with lowercase names (letters, digits and "-") can have images.');
    }
    return new ImageValue(slot, owner, chosen.mode);
  }
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const object = value as Readonly<Record<string, unknown>>;
    const keys = Object.keys(object);
    const snapshotOwner = field(object, 'owner');
    const snapshotMode = field(object, 'mode');
    const mode = IMAGE_MODES.find((candidate) => candidate === snapshotMode);
    if (
      keys.length === (snapshotMode === undefined ? 2 : 3) &&
      keys.every((key) => key === 'slot' || key === 'owner' || key === 'mode') &&
      field(object, 'slot') === slot &&
      (snapshotMode === undefined || mode !== undefined) &&
      typeof snapshotOwner === 'string' &&
      IMAGE_OWNER_PATTERN.test(snapshotOwner)
    ) {
      return new ImageValue(slot, snapshotOwner, mode ?? null);
    }
  }
  throw new ValueError(`Expected ${choices.map((choice) => `"${choice.file}"`).join(', ')} or "none".`);
}

/** Converts a parsed token value to the value type its spec declares. `owner` names the theme that supplied an image. */
export function convertValue(spec: TokenSpec, value: unknown, owner?: string): TokenValue {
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
    case 'angle':
      return toAngle(value);
    case 'gradient':
      return toGradient(value);
    case 'image':
      return toImage(value, spec.slot, owner);
    case 'number':
      return toNumber(value, spec.min, spec.max);
    case 'position':
      return toPosition(value);
  }
}
