import type { ImageSlot } from '../values/ImageValue.js';

/** Only `readThemeBundle` holds this, so every `CheckedImage` has passed the bundle's image checks. */
export const CHECKED_IMAGE_TOKEN: unique symbol = Symbol('CheckedImage');

export type ImageContentType = 'image/svg+xml' | 'image/png' | 'image/jpeg' | 'image/webp';

/**
 * An image from a theme bundle that passed every check: allowed type (detected from the bytes),
 * size and pixel limits, and no active SVG content. Pass these to `ThemeEngine.load` as `images`.
 */
export class CheckedImage {
  public readonly slot: ImageSlot;
  public readonly contentType: ImageContentType;
  readonly #bytes: Uint8Array;
  /** SVG export-tool leftovers that were repaired (empty if the file was stored as-is). */
  public readonly cleaned: readonly string[];

  /** Created by `readThemeBundle`; the token is not exported. */
  public constructor(token: typeof CHECKED_IMAGE_TOKEN, slot: ImageSlot, contentType: ImageContentType, bytes: Uint8Array, cleaned: readonly string[]) {
    if (token !== CHECKED_IMAGE_TOKEN) {
      throw new TypeError('Checked images are created by readThemeBundle.');
    }
    this.slot = slot;
    this.contentType = contentType;
    this.#bytes = bytes.slice();
    this.cleaned = Object.freeze([...cleaned]);
    Object.freeze(this);
  }

  /** A copy of the image file, ready to store. */
  public get bytes(): Uint8Array {
    return this.#bytes.slice();
  }

  public get size(): number {
    return this.#bytes.length;
  }
}
