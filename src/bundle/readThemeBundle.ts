import { findSvgActiveContent, prepareSvg, sniffImageType } from '@diademwom/icon-resolver/server';
import { DiagnosticBag, escapeText, quote, type Diagnostic } from '../diagnostics.js';
import { ThemeConfigError } from '../errors/errors.js';
import { DEFAULT_LIMITS } from '../safety/limits.js';
import { IMAGE_MODES, IMAGE_SLOTS, imageFile, type ImageMode, type ImageSlot } from '../values/ImageValue.js';
import { CHECKED_IMAGE_TOKEN, CheckedImage, type ImageContentType } from './CheckedImage.js';
import { pixelSize } from './imageHeader.js';
import { readZip, ZipError } from './zip.js';

/** Limits applied to every theme bundle. All are inclusive maximums. */
export interface BundleLimits {
  /** Size of the `.zip` file. */
  readonly maxBundleBytes: number;
  /** Size of `theme.json` once unpacked. */
  readonly maxThemeBytes: number;
  /** Size of each image once unpacked. */
  readonly maxImageBytes: number;
  /** Width and height of a PNG, JPEG or WebP, in pixels. */
  readonly maxImageSide: number;
}

export const DEFAULT_BUNDLE_LIMITS: BundleLimits = Object.freeze({
  maxBundleBytes: 10 * 1024 * 1024,
  maxThemeBytes: DEFAULT_LIMITS.maxBytes,
  maxImageBytes: 1024 * 1024,
  maxImageSide: 8192,
});

export interface ThemeBundleOptions {
  /** Label used as `file` in diagnostics. Defaults to `bundle.zip`. */
  readonly file?: string;
  readonly limits?: Partial<BundleLimits>;
}

export type ThemeBundleResult =
  | {
      readonly ok: true;
      /** The text of `theme.json`: pass it to `load` or `validate`, which check it like any theme. */
      readonly theme: string;
      /** Pass these to `load` or `validate` as `images`. */
      readonly images: readonly CheckedImage[];
      readonly errors: readonly [];
    }
  | { readonly ok: false; readonly errors: readonly Diagnostic[] };

const THEME_FILE = 'theme.json';
interface ImageFileSpec {
  readonly slot: ImageSlot;
  readonly mode: ImageMode | null;
  readonly type: ImageContentType;
}
const EXTENSIONS: Readonly<Record<ImageSlot, readonly (readonly [string, ImageContentType])[]>> = {
  backdrop: [
    ['svg', 'image/svg+xml'],
    ['png', 'image/png'],
    ['jpg', 'image/jpeg'],
    ['jpeg', 'image/jpeg'],
    ['webp', 'image/webp'],
  ],
  icon: [
    ['svg', 'image/svg+xml'],
    ['png', 'image/png'],
    ['webp', 'image/webp'],
  ],
  'backdrop-narrow': [
    ['svg', 'image/svg+xml'],
    ['png', 'image/png'],
    ['jpg', 'image/jpeg'],
    ['jpeg', 'image/jpeg'],
    ['webp', 'image/webp'],
  ],
};
/** Every image file name a bundle may contain (`backdrop.png`, `backdrop-dark.png`, …), with what its bytes must be. */
const IMAGE_FILES: ReadonlyMap<string, ImageFileSpec> = new Map(
  IMAGE_SLOTS.flatMap((slot) =>
    [null, ...IMAGE_MODES].flatMap((mode) =>
      EXTENSIONS[slot].map(([extension, type]) => [`${imageFile(slot, mode)}.${extension}`, { slot, mode, type }] as const),
    ),
  ),
);
/** `theme.json` plus one image per slot and mode: a plain, a light and a dark backdrop, icon and narrow backdrop. */
const MAX_ENTRIES = 1 + IMAGE_SLOTS.length * (1 + IMAGE_MODES.length);

/**
 * Unpacks and checks a theme bundle: a `.zip` holding `theme.json`, plus optionally a backdrop
 * (`backdrop.svg|png|jpg|webp`), an icon (`icon.svg|png|webp`) and a backdrop for narrow screens
 * (`backdrop-narrow.svg|png|jpg|webp`), each either plain or per mode
 * (`backdrop-light.png`, `icon-dark.svg`, …). The archive is read in memory and
 * never extracted to disk. Images must match their extension (by their bytes), stay within the size
 * and pixel limits, and SVGs must have no active content (icon-resolver's checks). Never throws for
 * bad content; verify a downloaded bundle's signature and hash before calling this.
 */
export function readThemeBundle(bytes: Uint8Array, options: ThemeBundleOptions = {}): ThemeBundleResult {
  const limits = resolveLimits(options.limits);
  const bag = new DiagnosticBag(options.file ?? 'bundle.zip');
  const fail = (code: 'invalid-bundle' | 'invalid-image', message: string): ThemeBundleResult => {
    bag.error({ code, message });
    return { ok: false, errors: bag.errors };
  };
  if (!(bytes instanceof Uint8Array)) {
    return fail('invalid-bundle', 'A theme bundle must be given as bytes (a Uint8Array).');
  }
  let entries;
  try {
    entries = readZip(bytes, {
      maxArchiveBytes: limits.maxBundleBytes,
      maxEntries: MAX_ENTRIES,
      maxEntryBytes: (name) => (name === THEME_FILE ? limits.maxThemeBytes : IMAGE_FILES.has(name) ? limits.maxImageBytes : undefined),
    });
  } catch (error: unknown) {
    if (error instanceof ZipError) {
      return fail('invalid-bundle', escapeText(error.message));
    }
    throw error;
  }
  const theme = entries.find((entry) => entry.name === THEME_FILE);
  if (theme === undefined) {
    return fail('invalid-bundle', `A theme bundle must contain ${quote(THEME_FILE)}.`);
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(theme.bytes).replace(/^﻿/, '');
  } catch {
    return fail('invalid-bundle', `${quote(THEME_FILE)} is not valid UTF-8.`);
  }
  const images: CheckedImage[] = [];
  for (const entry of entries) {
    const expected = IMAGE_FILES.get(entry.name);
    if (expected === undefined) {
      continue;
    }
    const file = imageFile(expected.slot, expected.mode);
    if (images.some((image) => image.file === file)) {
      return fail('invalid-bundle', `A theme bundle can have only one ${quote(file)} image.`);
    }
    const checked = checkImage(entry.name, entry.bytes, expected, limits);
    if (typeof checked === 'string') {
      return fail('invalid-image', checked);
    }
    images.push(checked);
  }
  return { ok: true, theme: text, images: Object.freeze(images), errors: [] };
}

/** Returns the checked image, or why it was refused. */
function checkImage(
  file: string,
  bytes: Uint8Array,
  { slot, mode, type }: ImageFileSpec,
  limits: BundleLimits,
): CheckedImage | string {
  const detected = sniffImageType(bytes);
  if (detected !== type) {
    return `${quote(file)} is not ${describe(type)}${detected === null ? '' : ` (it looks like ${escapeText(detected)})`}.`;
  }
  if (type === 'image/svg+xml') {
    const prepared = prepareSvg(bytes);
    if (!prepared.ok) {
      return `${quote(file)} was refused: SVG contains active content (${escapeText(prepared.reason.slice(0, 120))}).`;
    }
    const recheck = findSvgActiveContent(prepared.bytes);
    if (recheck !== null || prepared.bytes.length > limits.maxImageBytes) {
      return `${quote(file)} was refused: SVG contains active content (${escapeText((recheck ?? 'too large').slice(0, 120))}).`;
    }
    return new CheckedImage(CHECKED_IMAGE_TOKEN, slot, mode, type, prepared.bytes, prepared.cleaned);
  }
  const size = pixelSize(bytes, type);
  if (size === undefined || size.width === 0 || size.height === 0) {
    return `${quote(file)} has an unreadable image header.`;
  }
  if (size.width > limits.maxImageSide || size.height > limits.maxImageSide) {
    return `${quote(file)} is ${size.width}x${size.height} pixels; the limit is ${limits.maxImageSide} on each side.`;
  }
  return new CheckedImage(CHECKED_IMAGE_TOKEN, slot, mode, type, bytes, []);
}

function describe(type: ImageContentType): string {
  switch (type) {
    case 'image/svg+xml':
      return 'an SVG';
    case 'image/png':
      return 'a PNG';
    case 'image/jpeg':
      return 'a JPEG';
    case 'image/webp':
      return 'a WebP image';
  }
}

function resolveLimits(overrides: Partial<BundleLimits> | undefined): BundleLimits {
  const limits: BundleLimits = { ...DEFAULT_BUNDLE_LIMITS, ...overrides };
  for (const [key, value] of Object.entries(limits)) {
    if (!Number.isInteger(value) || value < 1) {
      throw new ThemeConfigError(`limits.${key} must be a positive integer.`);
    }
  }
  return limits;
}
