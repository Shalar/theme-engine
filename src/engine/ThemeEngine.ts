import { CheckedImage, type ImageContentType } from '../bundle/CheckedImage.js';
import type { TokenContract, TokenValue } from '../contract/tokenTypes.js';
import { compositeColor, contrastRatio } from '../contrast/wcag.js';
import { DiagnosticBag, escapeText, quote, type ContrastWarning, type Diagnostic } from '../diagnostics.js';
import { ThemeEngineInternalError } from '../errors/errors.js';
import { TerrazzoAdapter } from '../parse/TerrazzoAdapter.js';
import { ThemeDocument } from '../parse/ThemeDocument.js';
import { Prescan } from '../safety/Prescan.js';
import { ColorValue } from '../values/ColorValue.js';
import { GradientValue } from '../values/GradientValue.js';
import { imageFile, imageName, ImageValue, type ImageMode, type ImageSlot } from '../values/ImageValue.js';
import { Theme, THEME_TOKEN, type ThemeVariant } from './Theme.js';
import { ThemeRegistry, type ThemeRegistryOptions } from './ThemeRegistry.js';
import { enumerateVariants } from './variants.js';
import { VariantResolver } from './VariantResolver.js';

export { THEME_NAME_PATTERN, type EngineLogger } from './ThemeRegistry.js';

/** `warn` reports low-contrast pairs and loads the theme; `reject` refuses the theme. */
export type ContrastPolicy = 'warn' | 'reject';

export interface ThemeEngineOptions<TTokens extends TokenContract> extends ThemeRegistryOptions<TTokens> {
  /** Default for `ThemeLoadOptions.contrast`. Defaults to `warn`. */
  readonly contrast?: ContrastPolicy;
}

export interface ThemeLoadOptions {
  /** Name of an already loaded theme to override. The child only needs the tokens it changes. */
  readonly extends?: string;
  /** Label used as `file` in diagnostics. Defaults to `<name>.json`. */
  readonly file?: string;
  /** Overrides the engine's contrast policy for this theme, e.g. `reject` for third-party themes. */
  readonly contrast?: ContrastPolicy;
  /** A protected theme (such as a built-in) can't be replaced or unloaded afterwards. */
  readonly protected?: boolean;
  /**
   * The theme's images, from `readThemeBundle` (`@diademwom/theme-engine/bundle`). Every image the theme
   * uses must be supplied, and every supplied image must be used. Use `'installed'` when reloading a theme
   * whose images the app already checked and stored (for example after a restart).
   */
  readonly images?: readonly CheckedImage[] | 'installed';
}

/** An image to store under `name` (e.g. as the saved icon `theme-ocean-backdrop` or `theme-ocean-backdrop-dark`). */
export interface ThemeImage {
  readonly name: string;
  readonly slot: ImageSlot;
  /** The mode the image is for, or `null` for one image shared by every mode. */
  readonly mode: ImageMode | null;
  readonly contentType: ImageContentType;
  readonly bytes: Uint8Array;
  /** SVG export-tool leftovers that were repaired. */
  readonly cleaned: readonly string[];
}

/** What happened to a theme that extends the one just reloaded. */
export interface ThemeDependentResult {
  readonly name: string;
  readonly ok: boolean;
  /** Why the rebuild failed; the previous version of the dependent is kept. */
  readonly errors: readonly Diagnostic[];
}

export interface ThemeLoadSuccess<TTokens extends TokenContract> {
  readonly ok: true;
  readonly theme: Theme<TTokens>;
  readonly errors: readonly [];
  readonly warnings: readonly ContrastWarning[];
  /** Themes extending this one, rebuilt against the new version (empty for `validate`). */
  readonly dependents: readonly ThemeDependentResult[];
  /** Images supplied with this load, to store under their names (empty unless `images` were passed). */
  readonly images: readonly ThemeImage[];
  /**
   * Names of images the theme stored under this name had, that this version doesn't, and that no loaded
   * theme still uses (a theme extending this one may keep an inherited image, e.g. when its rebuild
   * fails). Safe to delete once the new version is stored. For `validate`, what `load` would make stale,
   * keeping any image another loaded theme uses.
   */
  readonly staleImages: readonly string[];
}

export interface ThemeLoadFailure {
  readonly ok: false;
  readonly errors: readonly Diagnostic[];
  readonly warnings: readonly ContrastWarning[];
}

export type ThemeLoadResult<TTokens extends TokenContract> = ThemeLoadSuccess<TTokens> | ThemeLoadFailure;

interface ThemeSource {
  readonly own: ThemeDocument;
  readonly options: ThemeLoadOptions;
}

type BuildResult<TTokens extends TokenContract> =
  | { readonly ok: true; readonly theme: Theme<TTokens>; readonly warnings: readonly ContrastWarning[]; readonly images: readonly ThemeImage[] }
  | { readonly ok: false; readonly errors: readonly Diagnostic[]; readonly warnings: readonly ContrastWarning[] };

/** Loads untrusted, visual-only themes and serves typed token lookups and CSS. */
export class ThemeEngine<TTokens extends TokenContract> extends ThemeRegistry<TTokens> {
  readonly #contrast: ContrastPolicy;
  readonly #adapter = new TerrazzoAdapter();
  readonly #sources = new Map<string, ThemeSource>();
  #queue: Promise<unknown> = Promise.resolve();

  public constructor(options: ThemeEngineOptions<TTokens>) {
    super(options);
    this.#contrast = options.contrast ?? 'warn';
  }

  /**
   * Validates a theme and stores it under `name`. `source` is parsed JSON (or a JSON string). Invalid
   * content returns `ok: false` with diagnostics; a previously loaded theme of that name is kept.
   * Themes that extend `name` are rebuilt against the new version. Loads run one at a time, in call order.
   */
  public load(name: string, source: unknown, options: ThemeLoadOptions = {}): Promise<ThemeLoadResult<TTokens>> {
    return this.enqueue(() => this.loadNow(name, source, options, true));
  }

  /**
   * Runs every check `load` would, without storing anything. Use it to preview a theme (including
   * `toCss`) before an admin installs it.
   */
  public validate(name: string, source: unknown, options: ThemeLoadOptions = {}): Promise<ThemeLoadResult<TTokens>> {
    return this.enqueue(() => this.loadNow(name, source, options, false));
  }

  /**
   * Names of every image a loaded theme uses, its own or inherited, sorted. After `unload`, delete a
   * theme's images (`themeImageNames(name)`) only if they aren't listed here: themes that extended it keep
   * their built versions, inherited images included.
   */
  public imagesInUse(): readonly string[] {
    return [...this.imagesUsedBy(this.names())].sort();
  }

  public override unload(name: string): boolean {
    const removed = super.unload(name);
    if (removed) {
      this.#sources.delete(name);
    }
    return removed;
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(task);
    this.#queue = run.catch(() => undefined);
    return run;
  }

  private async loadNow(name: string, source: unknown, options: ThemeLoadOptions, store: boolean): Promise<ThemeLoadResult<TTokens>> {
    const file = options.file ?? this.defaultFile(name);
    const bag = new DiagnosticBag(file);
    const fail = (): ThemeLoadFailure => ({ ok: false, errors: bag.errors, warnings: [] });
    if (!this.checkName(name, bag, store) || !this.checkBase(name, options.extends, bag)) {
      return fail();
    }
    const parsed = this.parseSource(source, bag);
    const clean = parsed === undefined ? undefined : new Prescan(this.limits, bag).run(parsed.value);
    const own = clean === undefined ? undefined : ThemeDocument.read(clean, file, bag, name);
    if (own === undefined) {
      return fail();
    }
    const built = await this.build(name, own, options, bag);
    if (!built.ok) {
      return built;
    }
    const previous = this.stored(name);
    const kept = new Set(imageNamesOf(built.theme, name));
    const dropped = previous === undefined ? [] : imageNamesOf(previous, name).filter((image) => !kept.has(image));
    const loaded = { ok: true, theme: built.theme, errors: [], warnings: built.warnings, images: built.images } as const;
    if (!store) {
      const inUse = this.imagesUsedBy(this.names().filter((other) => other !== name));
      return { ...loaded, staleImages: dropped.filter((image) => !inUse.has(image)), dependents: [] };
    }
    this.store(name, built.theme, options.protected === true);
    this.#sources.set(name, { own, options });
    const dependents = await this.rebuildDependents(name);
    // Only after the rebuilds: a dependent whose rebuild failed keeps its old version and may still use a dropped image.
    const inUse = this.imagesUsedBy(this.names());
    return { ...loaded, staleImages: dropped.filter((image) => !inUse.has(image)), dependents };
  }

  /** Every image name the named loaded themes use, whoever owns it. */
  private imagesUsedBy(names: readonly string[]): ReadonlySet<string> {
    const used = new Set<string>();
    for (const name of names) {
      const theme = this.stored(name);
      for (const image of theme === undefined ? [] : imageNamesOf(theme, undefined)) {
        used.add(image);
      }
    }
    return used;
  }

  private checkBase(name: string, base: string | undefined, bag: DiagnosticBag): boolean {
    if (base === undefined) {
      return true;
    }
    if (base === name || this.stored(base)?.document === undefined) {
      bag.error({
        code: 'unknown-base',
        message: `Base theme ${quote(base)} is not loaded${base === name ? ' (a theme cannot extend itself)' : ''}.`,
      });
      return false;
    }
    for (let ancestor: string | undefined = base, hops = 0; ancestor !== undefined && hops < 64; hops += 1) {
      if (ancestor === name) {
        bag.error({ code: 'circular-inheritance', message: `Theme ${quote(base)} already extends ${quote(name)}.` });
        return false;
      }
      ancestor = this.#sources.get(ancestor)?.options.extends;
    }
    return true;
  }

  /** Resolves every variant of `own` on top of its base, then applies the contrast policy. */
  private async build(name: string, own: ThemeDocument, options: ThemeLoadOptions, bag: DiagnosticBag): Promise<BuildResult<TTokens>> {
    const base = options.extends === undefined ? undefined : this.stored(options.extends)?.document;
    if (options.extends !== undefined && base === undefined) {
      bag.error({ code: 'unknown-base', message: `Base theme ${quote(options.extends)} is not loaded.` });
      return { ok: false, errors: bag.errors, warnings: [] };
    }
    const document = base === undefined ? own : base.extend(own);
    const modifiers = document.modifiers();
    const variants = enumerateVariants(modifiers, this.limits.maxVariants, bag);
    if (variants === undefined) {
      return { ok: false, errors: bag.errors, warnings: [] };
    }
    const resolver = new VariantResolver(this.contract, this.limits, this.#adapter, bag);
    const values = new Map<string, ReadonlyMap<string, TokenValue>>();
    for (const variant of variants) {
      const resolved = await resolver.resolve(document, { input: variant.input, variantId: modifiers.length === 0 ? undefined : variant.id });
      if (resolved !== undefined) {
        values.set(variant.id, resolved);
      }
    }
    if (bag.hasErrors || values.size !== variants.length) {
      if (!bag.hasErrors) {
        throw new ThemeEngineInternalError('A variant failed without a diagnostic.', name);
      }
      return { ok: false, errors: bag.errors, warnings: [] };
    }
    const images = this.checkImages(name, values, variants, options.images, bag);
    if (images === undefined) {
      return { ok: false, errors: bag.errors, warnings: [] };
    }
    const policy = options.contrast ?? this.#contrast;
    const contrast = this.contrastFindings(values, variants, bag.file, policy === 'reject' ? 'error' : 'warning');
    if (policy === 'reject' && contrast.length > 0) {
      return { ok: false, errors: contrast, warnings: [] };
    }
    const theme = new Theme<TTokens>(THEME_TOKEN, {
      name,
      contract: this.contract,
      document,
      modifiers,
      variants,
      values,
      cssPrefix: this.cssPrefix,
      imageUrl: this.imageUrl,
      isFallback: false,
    });
    return { ok: true, theme, warnings: contrast, images };
  }

  /**
   * Matches the images this theme uses (its own, not inherited ones) against the supplied images, by
   * file: `backdrop`, `backdrop-light` and `backdrop-dark` are separate images.
   * Returns the images to store, or `undefined` after reporting a problem.
   */
  private checkImages(
    name: string,
    values: ReadonlyMap<string, ReadonlyMap<string, TokenValue>>,
    variants: readonly ThemeVariant[],
    supplied: readonly CheckedImage[] | 'installed' | undefined,
    bag: DiagnosticBag,
  ): readonly ThemeImage[] | undefined {
    // Keyed by file stem (`backdrop`, `backdrop-dark`): the first token path that uses it.
    const used = new Map<string, string>();
    for (const variant of variants) {
      for (const [path, value] of values.get(variant.id) ?? []) {
        if (value instanceof ImageValue && value.slot !== null && value.owner === name) {
          const file = imageFile(value.slot, value.mode);
          if (!used.has(file)) {
            used.set(file, path);
          }
        }
      }
    }
    if (supplied === 'installed') {
      return [];
    }
    const byFile = new Map<string, CheckedImage>();
    for (const image of supplied ?? []) {
      if (!(image instanceof CheckedImage)) {
        bag.error({ code: 'invalid-image', message: 'Images must come from readThemeBundle.' });
        return undefined;
      }
      if (byFile.has(image.file)) {
        bag.error({ code: 'invalid-image', message: `More than one ${quote(image.file)} image was supplied.` });
        return undefined;
      }
      byFile.set(image.file, image);
    }
    let ok = true;
    for (const [file, path] of used) {
      if (!byFile.has(file)) {
        ok = false;
        bag.error({
          code: 'missing-image',
          message: `Token ${quote(path)} uses the ${quote(file)} image, but the theme was loaded without it. Load the theme bundle, or pass images: 'installed' if the app already stored it.`,
          tokenPath: path,
        });
      }
    }
    for (const file of byFile.keys()) {
      if (!used.has(file)) {
        ok = false;
        bag.error({ code: 'unused-image', message: `The bundle has a ${quote(file)} image, but no token of this theme uses it.` });
      }
    }
    if (!ok) {
      return undefined;
    }
    return [...byFile.values()].map((image) =>
      Object.freeze({
        name: imageName(name, image.slot, image.mode),
        slot: image.slot,
        mode: image.mode,
        contentType: image.contentType,
        bytes: image.bytes,
        cleaned: image.cleaned,
      }),
    );
  }

  /** Rebuilds themes that extend `base` (directly or indirectly); a failed rebuild keeps the old version. */
  private async rebuildDependents(base: string): Promise<readonly ThemeDependentResult[]> {
    const results: ThemeDependentResult[] = [];
    const pending = [base];
    const done = new Set<string>([base]);
    for (let parent = pending.shift(); parent !== undefined; parent = pending.shift()) {
      for (const [name, source] of this.#sources) {
        if (source.options.extends !== parent || done.has(name)) {
          continue;
        }
        done.add(name);
        const bag = new DiagnosticBag(source.options.file ?? this.defaultFile(name));
        const built = await this.build(name, source.own, source.options, bag);
        if (built.ok) {
          this.store(name, built.theme, false);
          pending.push(name);
        }
        results.push({ name, ok: built.ok, errors: built.ok ? [] : built.errors });
      }
    }
    return results;
  }

  private parseSource(source: unknown, bag: DiagnosticBag): { readonly value: unknown } | undefined {
    if (typeof source !== 'string') {
      return { value: source };
    }
    if (source.length > this.limits.maxBytes) {
      bag.error({ code: 'too-large', message: `The theme is larger than ${this.limits.maxBytes} characters.` });
      return undefined;
    }
    try {
      return { value: JSON.parse(source) as unknown };
    } catch (error: unknown) {
      const detail = error instanceof SyntaxError ? ` ${escapeText(error.message.slice(0, 160))}` : '';
      bag.error({ code: 'invalid-json', message: `The theme is not valid JSON.${detail}` });
      return undefined;
    }
  }

  private contrastFindings(
    values: ReadonlyMap<string, ReadonlyMap<string, TokenValue>>,
    variants: readonly ThemeVariant[],
    file: string,
    severity: 'warning' | 'error',
  ): readonly ContrastWarning[] {
    const findings: ContrastWarning[] = [];
    for (const variant of variants) {
      const resolved = values.get(variant.id);
      for (const pair of this.contract.contrastPairs) {
        const foreground = resolved?.get(pair.foreground) as ColorValue;
        const background = resolved?.get(pair.background);
        const unders = pair.under.map((path) => resolved?.get(path) as ColorValue);
        const { ratio, stop, under } = lowestContrast(foreground, background as ColorValue | GradientValue, unders, pair.under);
        if (ratio + 1e-9 >= pair.minRatio) {
          continue;
        }
        const rounded = Math.floor(ratio * 100) / 100;
        const where = `${stop === undefined ? '' : ` (at gradient stop ${stop + 1})`}${under === undefined ? '' : ` over ${under}`}`;
        findings.push(
          Object.freeze({
            code: 'low-contrast',
            severity,
            file,
            tokenPath: pair.foreground,
            variant: variant.id,
            foreground: pair.foreground,
            background: pair.background,
            ratio: rounded,
            minRatio: pair.minRatio,
            ...(stop === undefined ? {} : { stop }),
            ...(under === undefined ? {} : { under }),
            message: `${pair.foreground} on ${pair.background}${where} has a contrast ratio of ${rounded.toFixed(2)}:1 in variant "${variant.id}"; the minimum is ${pair.minRatio}:1.`,
          }),
        );
      }
    }
    return findings;
  }
}

/**
 * The lowest contrast of `foreground` against the background (each stop of a gradient), composited over each of
 * `unders` when there are any. Returns where it was lowest: the stop, and the `under` path.
 */
function lowestContrast(
  foreground: ColorValue,
  background: ColorValue | GradientValue,
  unders: readonly ColorValue[],
  underPaths: readonly string[],
): { readonly ratio: number; readonly stop: number | undefined; readonly under: string | undefined } {
  const layers: readonly { readonly color: ColorValue; readonly stop: number | undefined }[] = background instanceof GradientValue
    ? background.stops.map((stop, index) => ({ color: stop.color, stop: index }))
    : [{ color: background, stop: undefined }];
  let lowest: { ratio: number; stop: number | undefined; under: string | undefined } = { ratio: Infinity, stop: undefined, under: undefined };
  for (const layer of layers) {
    const candidates = unders.length === 0
      ? [{ color: layer.color, under: undefined }]
      : unders.map((under, index) => ({ color: layer.color.alpha >= 1 ? layer.color : compositeColor(layer.color, under), under: underPaths[index] }));
    for (const candidate of candidates) {
      const ratio = contrastRatio(foreground, candidate.color);
      if (ratio < lowest.ratio) {
        // Name the under only when it made a difference (a translucent background).
        lowest = { ratio, stop: layer.stop, under: layer.color.alpha >= 1 ? undefined : candidate.under };
      }
    }
  }
  return lowest;
}

/** Saved-icon names of the images a theme uses: only those `owner` owns, or all of them when `owner` is undefined. */
function imageNamesOf<TTokens extends TokenContract>(theme: Theme<TTokens>, owner: string | undefined): readonly string[] {
  const names = new Set<string>();
  for (const variant of theme.variants) {
    for (const value of Object.values(theme.resolve(variant.input) as Readonly<Record<string, TokenValue>>)) {
      if (value instanceof ImageValue && value.name !== null && (owner === undefined || value.owner === owner)) {
        names.add(value.name);
      }
    }
  }
  return [...names].sort();
}
