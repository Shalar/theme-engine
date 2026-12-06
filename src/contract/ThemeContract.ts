import { ThemeConfigError } from '../errors/errors.js';
import { GRADIENT_SHAPES } from '../values/GradientValue.js';
import { IMAGE_SLOTS } from '../values/ImageValue.js';
import {
  DTCG_TYPE_OF,
  type ColorTokenPath,
  type GradientTokenPath,
  type SpecValue,
  type TokenContract,
  type TokenPath,
  type TokenSpec,
} from './tokenTypes.js';

/** Contract paths are dot-separated segments of lowercase letters, digits and `-`. */
export const PATH_SEGMENT_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
export const DEFAULT_MIN_CONTRAST = 4.5;

export type TokenSpecMap = Readonly<Record<string, TokenSpec>>;

export type TokensOf<TSpecs extends TokenSpecMap> = {
  readonly [P in keyof TSpecs & string]: SpecValue<TSpecs[P]>;
};

export interface ContrastPair<TPath extends string = string, TBackgroundPath extends string = TPath> {
  readonly foreground: TPath;
  /** A color token, or a gradient token: then the foreground is checked against every stop. */
  readonly background: TPath | TBackgroundPath;
  /**
   * What the background sits on: one color token, or several (a highlight shown on a card and on the page).
   * A translucent background (or gradient stop) is composited over each before checking, and the lowest ratio
   * counts. Without it, the background's alpha is ignored (it is treated as opaque).
   */
  readonly under?: TPath | readonly TPath[];
  /** Overrides the contract's `minContrast` for this pair. */
  readonly minRatio?: number;
}

export const COLOR_SCHEMES = ['light', 'dark', 'normal'] as const;
export const BACKDROP_LAYOUTS = ['tile', 'cover', 'contain'] as const;
export type BackdropLayout = (typeof BACKDROP_LAYOUTS)[number];
/** Custom properties `toCss` derives from the `backdrop` option (before `cssPrefix`). */
export const BACKDROP_PROPERTIES = ['backdrop-layers', 'backdrop-repeat', 'backdrop-size', 'backdrop-position'] as const;
/** The default `narrowWidth`: screens up to this many CSS pixels wide get the narrow backdrop. */
export const DEFAULT_NARROW_WIDTH = 640;

/**
 * Links the tokens that make up the page backdrop. `toCss` then writes `--backdrop-layers` (the image
 * on top of the gradient), `--backdrop-repeat`, `--backdrop-size` and `--backdrop-position`, and, when the
 * theme has a narrow backdrop, the same properties again inside `@media (max-width: <narrowWidth>px)`.
 */
export interface BackdropOptions<
  TImagePath extends string = string,
  TIdPath extends string = string,
  TDimensionPath extends string = string,
  TGradientPath extends string = string,
  TPositionPath extends string = string,
> {
  /** An image token for the `backdrop` slot. */
  readonly image?: TImagePath;
  /** An ID token whose IDs are `tile`, `cover` and/or `contain`. Required with `image`. */
  readonly layout?: TIdPath;
  /** A dimension token: the tile width for `tile` (0 means the image's own size). */
  readonly tileSize?: TDimensionPath;
  /** A gradient token, drawn under the image. */
  readonly gradient?: TGradientPath;
  /**
   * A position token: the image's focal point, kept in view when `cover` crops it (and where `contain` places it).
   * Without it, the image is centred.
   */
  readonly focus?: TPositionPath;
  /**
   * An image token for the `backdrop-narrow` slot: drawn instead of the backdrop on screens up to `narrowWidth`
   * pixels wide, with the same layout and focus. Themes set it to `"none"` to keep their backdrop on phones.
   */
  readonly narrowImage?: TImagePath;
  /** The widest screen, in CSS pixels, that gets the narrow backdrop (200 to 2000). Defaults to 640. */
  readonly narrowWidth?: number;
}

export interface ContractOptions<
  TColorPath extends string,
  TIdPath extends string = string,
  TGradientPath extends string = string,
  TImagePath extends string = string,
  TDimensionPath extends string = string,
  TPositionPath extends string = string,
> {
  /**
   * An ID token whose IDs are `light`, `dark` or `normal`. When set, `toCss` also writes
   * `color-scheme: <value>;` in each rule, so native controls and scrollbars follow the theme.
   */
  readonly colorScheme?: TIdPath;
  /** Foreground and background pairs that `load` checks for contrast. */
  readonly contrastPairs?: readonly ContrastPair<TColorPath, TGradientPath>[];
  /** Default minimum ratio. Defaults to 4.5 (WCAG AA, normal text). */
  readonly minContrast?: number;
  /** The page backdrop: an image, its layout, and a gradient under it. */
  readonly backdrop?: BackdropOptions<TImagePath, TIdPath, TDimensionPath, TGradientPath, TPositionPath>;
}

type PathsOfKind<TSpecs extends TokenSpecMap, TKind extends string> = {
  [P in keyof TSpecs & string]: TSpecs[P]['kind'] extends TKind ? P : never;
}[keyof TSpecs & string];

type IdPathsOf<TSpecs extends TokenSpecMap> = {
  [P in keyof TSpecs & string]: TSpecs[P]['kind'] extends 'id' ? P : never;
}[keyof TSpecs & string];

type ColorPathsOf<TSpecs extends TokenSpecMap> = {
  [P in keyof TSpecs & string]: TSpecs[P]['kind'] extends 'color' ? P : never;
}[keyof TSpecs & string];

type GradientPathsOf<TSpecs extends TokenSpecMap> = PathsOfKind<TSpecs, 'gradient'>;
type ImagePathsOf<TSpecs extends TokenSpecMap> = PathsOfKind<TSpecs, 'image'>;
type DimensionPathsOf<TSpecs extends TokenSpecMap> = PathsOfKind<TSpecs, 'dimension'>;
type PositionPathsOf<TSpecs extends TokenSpecMap> = PathsOfKind<TSpecs, 'position'>;

/** A contrast pair as the contract resolved it: `under` is always a list (empty for none). */
export interface ResolvedPair {
  readonly foreground: string;
  readonly background: string;
  readonly under: readonly string[];
  readonly minRatio: number;
}

/** The resolved `backdrop` option. */
export interface ResolvedBackdrop {
  readonly image: string | undefined;
  readonly layout: string | undefined;
  readonly tileSize: string | undefined;
  readonly gradient: string | undefined;
  readonly focus: string | undefined;
  readonly narrowImage: string | undefined;
  /** Always set (the default when the contract has no narrow image). */
  readonly narrowWidth: number;
}

/** The app's allowlist of token paths and types. Create it with `defineContract`. */
export class ThemeContract<TTokens extends TokenContract> {
  public readonly paths: readonly TokenPath<TTokens>[];
  public readonly contrastPairs: readonly ResolvedPair[];
  /** The ID token that sets `color-scheme`, if any. */
  public readonly colorScheme: string | undefined;
  /** The tokens that make up the backdrop, if any. */
  public readonly backdrop: ResolvedBackdrop | undefined;
  private readonly specs: ReadonlyMap<string, TokenSpec>;

  private constructor(specs: TokenSpecMap, options: ContractOptions<string>) {
    const entries = Object.entries(specs).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    if (entries.length === 0) {
      throw new ThemeConfigError('A theme contract must declare at least one token.');
    }
    const cssNames = new Map<string, string>();
    for (const [path, spec] of entries) {
      ThemeContract.assertPath(path);
      ThemeContract.assertSpec(path, spec);
      const names = [path.replaceAll('.', '-'), ...(spec.kind === 'typography' ? [`${path.replaceAll('.', '-')}-letter-spacing`] : [])];
      for (const name of names) {
        const other = cssNames.get(name);
        if (other !== undefined) {
          throw new ThemeConfigError(`Tokens "${other}" and "${path}" map to the same CSS variable name "--${name}".`);
        }
        cssNames.set(name, path);
      }
    }
    for (const [path] of entries) {
      const prefix = `${path}.`;
      const nested = entries.find(([other]) => other.startsWith(prefix));
      if (nested !== undefined) {
        throw new ThemeConfigError(`Token "${path}" cannot also be a group containing "${nested[0]}".`);
      }
    }
    this.specs = new Map(entries);
    for (const [path, spec] of entries) {
      if (spec.kind === 'gradient') {
        this.assertGradientLinks(path, spec.shape, spec.angle);
      }
    }
    this.paths = Object.freeze(entries.map(([path]) => path));
    const minContrast = options.minContrast ?? DEFAULT_MIN_CONTRAST;
    ThemeContract.assertRatio('minContrast', minContrast);
    this.contrastPairs = Object.freeze(
      (options.contrastPairs ?? []).map((pair) => {
        if (this.specs.get(pair.foreground)?.kind !== 'color') {
          throw new ThemeConfigError(`Contrast pair token "${pair.foreground}" must be a declared color token.`);
        }
        const backgroundKind = this.specs.get(pair.background)?.kind;
        if (backgroundKind !== 'color' && backgroundKind !== 'gradient') {
          throw new ThemeConfigError(`Contrast pair background "${pair.background}" must be a declared color or gradient token.`);
        }
        const under: readonly string[] = pair.under === undefined ? [] : typeof pair.under === 'string' ? [pair.under] : [...pair.under];
        if (under.length > 8 || new Set(under).size !== under.length) {
          throw new ThemeConfigError(`"under" for ${pair.foreground}/${pair.background} must list at most 8 different tokens.`);
        }
        const notColor = under.find((path) => this.specs.get(path)?.kind !== 'color');
        if (notColor !== undefined) {
          throw new ThemeConfigError(`"under" for ${pair.foreground}/${pair.background} must name color tokens; "${notColor}" is not one.`);
        }
        const minRatio = pair.minRatio ?? minContrast;
        ThemeContract.assertRatio(`minRatio for ${pair.foreground}/${pair.background}`, minRatio);
        return Object.freeze({ foreground: pair.foreground, background: pair.background, under: Object.freeze(under), minRatio });
      }),
    );
    this.colorScheme = options.colorScheme;
    if (options.colorScheme !== undefined) {
      const spec = this.specs.get(options.colorScheme);
      const allowed: readonly string[] = COLOR_SCHEMES;
      if (spec?.kind !== 'id' || !spec.ids.every((id) => allowed.includes(id))) {
        throw new ThemeConfigError(`colorScheme "${options.colorScheme}" must be an ID token whose IDs are light, dark or normal.`);
      }
    }
    this.backdrop = options.backdrop === undefined ? undefined : this.resolveBackdrop(options.backdrop, cssNames);
    Object.freeze(this);
  }

  /** @internal */
  public static create<TSpecs extends TokenSpecMap>(
    specs: TSpecs,
    options: ContractOptions<string>,
  ): ThemeContract<TokensOf<TSpecs>> {
    return new ThemeContract<TokensOf<TSpecs>>(specs, options);
  }

  public specOf(path: string): TokenSpec | undefined {
    return this.specs.get(path);
  }

  public has(path: string): path is TokenPath<TTokens> {
    return this.specs.has(path);
  }

  public dtcgTypeOf(path: string): string | undefined {
    const spec = this.specs.get(path);
    return spec === undefined ? undefined : DTCG_TYPE_OF[spec.kind];
  }

  private assertGradientLinks(path: string, shape: string, angle: string): void {
    const shapeSpec = this.specs.get(shape);
    const allowed: readonly string[] = GRADIENT_SHAPES;
    if (shapeSpec?.kind !== 'id' || !shapeSpec.ids.every((id) => allowed.includes(id))) {
      throw new ThemeConfigError(`The shape of gradient "${path}" must be an ID token whose IDs are linear and/or radial; "${shape}" is not.`);
    }
    if (this.specs.get(angle)?.kind !== 'angle') {
      throw new ThemeConfigError(`The angle of gradient "${path}" must be an angle token; "${angle}" is not.`);
    }
  }

  private resolveBackdrop(backdrop: BackdropOptions, cssNames: ReadonlyMap<string, string>): ResolvedBackdrop {
    const kindOf = (path: string | undefined): string | undefined => (path === undefined ? undefined : this.specs.get(path)?.kind);
    const imageSpec = backdrop.image === undefined ? undefined : this.specs.get(backdrop.image);
    if (backdrop.image !== undefined && (imageSpec?.kind !== 'image' || imageSpec.slot !== 'backdrop')) {
      throw new ThemeConfigError(`backdrop.image "${backdrop.image}" must be an image token for the "backdrop" slot.`);
    }
    if (backdrop.image === undefined && backdrop.gradient === undefined) {
      throw new ThemeConfigError('backdrop needs an image, a gradient, or both.');
    }
    const layoutSpec = backdrop.layout === undefined ? undefined : this.specs.get(backdrop.layout);
    const layouts: readonly string[] = BACKDROP_LAYOUTS;
    if (backdrop.layout !== undefined && (layoutSpec?.kind !== 'id' || !layoutSpec.ids.every((id) => layouts.includes(id)))) {
      throw new ThemeConfigError(`backdrop.layout "${backdrop.layout}" must be an ID token whose IDs are tile, cover and/or contain.`);
    }
    if (backdrop.image !== undefined && backdrop.layout === undefined) {
      throw new ThemeConfigError('backdrop.layout is required with backdrop.image.');
    }
    if (backdrop.tileSize !== undefined && kindOf(backdrop.tileSize) !== 'dimension') {
      throw new ThemeConfigError(`backdrop.tileSize "${backdrop.tileSize}" must be a dimension token.`);
    }
    if (backdrop.gradient !== undefined && kindOf(backdrop.gradient) !== 'gradient') {
      throw new ThemeConfigError(`backdrop.gradient "${backdrop.gradient}" must be a gradient token.`);
    }
    if (backdrop.focus !== undefined && kindOf(backdrop.focus) !== 'position') {
      throw new ThemeConfigError(`backdrop.focus "${backdrop.focus}" must be a position token.`);
    }
    const narrowSpec = backdrop.narrowImage === undefined ? undefined : this.specs.get(backdrop.narrowImage);
    if (backdrop.narrowImage !== undefined && (narrowSpec?.kind !== 'image' || narrowSpec.slot !== 'backdrop-narrow' || backdrop.image === undefined)) {
      throw new ThemeConfigError(`backdrop.narrowImage "${backdrop.narrowImage}" must be an image token for the "backdrop-narrow" slot, beside backdrop.image.`);
    }
    const narrowWidth = backdrop.narrowWidth ?? DEFAULT_NARROW_WIDTH;
    if (!Number.isInteger(narrowWidth) || narrowWidth < 200 || narrowWidth > 2000) {
      throw new ThemeConfigError('backdrop.narrowWidth must be a whole number of pixels from 200 to 2000.');
    }
    for (const name of BACKDROP_PROPERTIES) {
      const other = cssNames.get(name);
      if (other !== undefined) {
        throw new ThemeConfigError(`Token "${other}" maps to "--${name}", which the backdrop option writes.`);
      }
    }
    return Object.freeze({
      image: backdrop.image,
      layout: backdrop.layout,
      tileSize: backdrop.tileSize,
      gradient: backdrop.gradient,
      focus: backdrop.focus,
      narrowImage: backdrop.narrowImage,
      narrowWidth,
    });
  }

  private static assertPath(path: string): void {
    const segments = path.split('.');
    if (segments.length > 8 || !segments.every((segment) => PATH_SEGMENT_PATTERN.test(segment))) {
      throw new ThemeConfigError(
        `Invalid token path ${JSON.stringify(path)}: use up to 8 dot-separated segments of lowercase letters, digits and "-".`,
      );
    }
  }

  private static assertSpec(path: string, spec: TokenSpec): void {
    if (spec.kind === 'id') {
      if (spec.ids.length === 0 || new Set(spec.ids).size !== spec.ids.length) {
        throw new ThemeConfigError(`ID token "${path}" must declare at least one ID, with no duplicates.`);
      }
      const bad = spec.ids.find((id) => !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id));
      if (bad !== undefined) {
        throw new ThemeConfigError(`ID ${JSON.stringify(bad)} for "${path}" must use letters, digits, "_" and "-".`);
      }
    }
    if (spec.kind === 'number' && !(Number.isFinite(spec.min) && Number.isFinite(spec.max) && spec.min < spec.max)) {
      throw new ThemeConfigError(`Number token "${path}" needs a finite min below a finite max.`);
    }
    const slots: readonly string[] = IMAGE_SLOTS;
    if (spec.kind === 'image' && !slots.includes(spec.slot)) {
      throw new ThemeConfigError(`Image token "${path}" must use the slot ${IMAGE_SLOTS.map((slot) => `"${slot}"`).join(', ')}.`);
    }
  }

  private static assertRatio(label: string, ratio: number): void {
    if (!Number.isFinite(ratio) || ratio < 1 || ratio > 21) {
      throw new ThemeConfigError(`${label} must be a number from 1 to 21.`);
    }
  }
}

/**
 * Declares the tokens an app reads. Themes must provide every declared token with the declared type,
 * and may not provide anything else.
 */
export function defineContract<const TSpecs extends TokenSpecMap>(
  specs: TSpecs,
  options: ContractOptions<ColorPathsOf<TSpecs>, IdPathsOf<TSpecs>, GradientPathsOf<TSpecs>, ImagePathsOf<TSpecs>, DimensionPathsOf<TSpecs>, PositionPathsOf<TSpecs>> = {},
): ThemeContract<TokensOf<TSpecs>> {
  return ThemeContract.create(specs, options);
}

export type ContractTokens<TContract> = TContract extends ThemeContract<infer TTokens> ? TTokens : never;
export type { ColorTokenPath, GradientTokenPath };
