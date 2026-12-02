export const IMAGE_SLOTS = ['backdrop', 'icon'] as const;
export type ImageSlot = (typeof IMAGE_SLOTS)[number];

/**
 * Theme names that can own images. Image names (`theme-<owner>-<slot>`) must be valid saved-icon
 * names, which allow only lowercase letters, digits and `-`.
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
  /** The theme that supplied the image (a base theme, for an inherited image). */
  public readonly owner: string | null;
  /** The saved-icon name, `theme-<owner>-<slot>`, or `null` for none. */
  public readonly name: string | null;

  public constructor(slot: ImageSlot | null, owner: string | null) {
    if ((slot === null) !== (owner === null) || (owner !== null && !IMAGE_OWNER_PATTERN.test(owner))) {
      throw new TypeError('An image needs both a slot and a valid owner, or neither.');
    }
    this.slot = slot;
    this.owner = owner;
    this.name = slot === null || owner === null ? null : imageName(owner, slot);
    Object.freeze(this);
  }

  /** `"none"`, or `{ slot, owner }` (the snapshot form). */
  public toJSON(): 'none' | { readonly slot: ImageSlot; readonly owner: string } {
    return this.slot === null || this.owner === null ? 'none' : { slot: this.slot, owner: this.owner };
  }
}

/** The saved-icon name for a theme's image slot, e.g. `theme-ocean-backdrop`. */
export function imageName(owner: string, slot: ImageSlot): string {
  return `theme-${owner}-${slot}`;
}

export const NO_IMAGE = new ImageValue(null, null);
