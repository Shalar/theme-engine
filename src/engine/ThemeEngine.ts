import type { TokenContract, TokenValue } from '../contract/tokenTypes.js';
import { contrastRatio } from '../contrast/wcag.js';
import { DiagnosticBag, escapeText, quote, type ContrastWarning, type Diagnostic } from '../diagnostics.js';
import { ThemeEngineInternalError } from '../errors/errors.js';
import { TerrazzoAdapter } from '../parse/TerrazzoAdapter.js';
import { ThemeDocument } from '../parse/ThemeDocument.js';
import { Prescan } from '../safety/Prescan.js';
import type { ColorValue } from '../values/ColorValue.js';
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
  | { readonly ok: true; readonly theme: Theme<TTokens>; readonly warnings: readonly ContrastWarning[] }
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
    const own = clean === undefined ? undefined : ThemeDocument.read(clean, file, bag);
    if (own === undefined) {
      return fail();
    }
    const built = await this.build(name, own, options, bag);
    if (!built.ok) {
      return built;
    }
    if (!store) {
      return { ok: true, theme: built.theme, errors: [], warnings: built.warnings, dependents: [] };
    }
    this.store(name, built.theme, options.protected === true);
    this.#sources.set(name, { own, options });
    const dependents = await this.rebuildDependents(name);
    return { ok: true, theme: built.theme, errors: [], warnings: built.warnings, dependents };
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
      isFallback: false,
    });
    return { ok: true, theme, warnings: contrast };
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
        const ratio = contrastRatio(resolved?.get(pair.foreground) as ColorValue, resolved?.get(pair.background) as ColorValue);
        if (ratio + 1e-9 >= pair.minRatio) {
          continue;
        }
        const rounded = Math.floor(ratio * 100) / 100;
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
            message: `${pair.foreground} on ${pair.background} has a contrast ratio of ${rounded.toFixed(2)}:1 in variant "${variant.id}"; the minimum is ${pair.minRatio}:1.`,
          }),
        );
      }
    }
    return findings;
  }
}
