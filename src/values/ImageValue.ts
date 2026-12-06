/** `backdrop-narrow` is an optional second backdrop for narrow screens (phones), used below the contract's `narrowWidth`. */
export const IMAGE_SLOTS = ['backdrop', 'icon', 'backdrop-narrow'] as const;
export type ImageSlot = (typeof IMAGE_SLOTS)[number];

/** Modes an image can be made for. A theme with one image for every mode uses the plain slot name. */
export const IMAGE_MODES = ['light', 'dark'] as const;
export type ImageMode = (typeof IMAGE_MODES)[number];

/**
 * Theme names that can own images. Image names (`theme-<owner>-<slot>[-<mode>]`) must be valid
 * saved-icon names, which allow only lowercase letters, digits and `-`.
 */
export const IMAGE_OWNER_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

/**
 * A theme image: a bundled backdrop or icon, or none. The image itself is stored by the app under
 * `name`; the theme only refers to it. Immutable.
 */
export class ImageValue {
  public readonly kind = 'image';
  /** `null` when the theme sets this token to `"none"`. */
  public readonly slot: ImageSlot | null;
  /** The mode the image was made for (`backdrop-dark`), or `null` for a plain `backdrop` or none. */
  public readonly mode: ImageMode | null;
  /** The theme that supplied the image (a base theme, for an inherited image). */
  public readonly owner: string | null;
  /** The saved-icon name, `theme-<owner>-<slot>[-<mode>]`, or `null` for none. */
  public readonly name: string | null;

  public constructor(slot: ImageSlot | null, owner: string | null, mode: ImageMode | null = null) {
    if (
      (slot === null) !== (owner === null) ||
      (owner !== null && !IMAGE_OWNER_PATTERN.test(owner)) ||
      (mode !== null && (slot === null || !(IMAGE_MODES as readonly string[]).includes(mode)))
    ) {
      throw new TypeError('An image needs both a slot and a valid owner, or neither, and a mode only with a slot.');
    }
    this.slot = slot;
    this.mode = mode;
    this.owner = owner;
    this.name = slot === null || owner === null ? null : imageName(owner, slot, mode);
    Object.freeze(this);
  }

  /** `"none"`, or `{ slot, owner }` with `mode` for a per-mode image (the snapshot form). */
  public toJSON(): 'none' | { readonly slot: ImageSlot; readonly owner: string; readonly mode?: ImageMode } {
    if (this.slot === null || this.owner === null) {
      return 'none';
    }
    return this.mode === null ? { slot: this.slot, owner: this.owner } : { slot: this.slot, owner: this.owner, mode: this.mode };
  }
}

/** The file stem a theme uses for an image, e.g. `backdrop` or `backdrop-dark`. */
export function imageFile(slot: ImageSlot, mode: ImageMode | null = null): string {
  return mode === null ? slot : `${slot}-${mode}`;
}

/** The saved-icon name for a theme's image, e.g. `theme-ocean-backdrop` or `theme-ocean-backdrop-dark`. */
export function imageName(owner: string, slot: ImageSlot, mode: ImageMode | null = null): string {
  return `theme-${owner}-${imageFile(slot, mode)}`;
}

/**
 * Every saved-icon name a theme's own images can have (plain, light and dark, for each slot). Use it
 * when uninstalling, rather than a `theme-<owner>-` prefix match, which would also match a theme
 * named `<owner>-something`.
 */
export function themeImageNames(owner: string): readonly string[] {
  return IMAGE_SLOTS.flatMap((slot) => [null, ...IMAGE_MODES].map((mode) => imageName(owner, slot, mode)));
}

export const NO_IMAGE = new ImageValue(null, null);
