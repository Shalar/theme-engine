import type { ThemeContract } from '../contract/ThemeContract.js';
import type { TokenContract, TokenPath, TokenSelection, TokenValue } from '../contract/tokenTypes.js';
import { assertPrefix, type ImageUrlBuilder } from '../css/CssWriter.js';
import { quote, type DiagnosticBag } from '../diagnostics.js';
import { ThemeConfigError, UnknownTokenError } from '../errors/errors.js';
import { createFallbackTheme } from '../fallback/FallbackTheme.js';
import { DEFAULT_LIMITS, type ThemeLimits } from '../safety/limits.js';
import type { Theme, ThemeInput } from './Theme.js';

/** Theme names appear in CSS selectors and diagnostics, so they are restricted. */
export const THEME_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export interface EngineLogger {
  warn(message: string): void;
}

export interface ThemeRegistryOptions<TTokens extends TokenContract> {
  readonly contract: ThemeContract<TTokens>;
  /** Used when a lookup names a theme that isn't loaded. */
  readonly defaultTheme?: string;
  /** Prefix for CSS variable names, e.g. `app` gives `--app-color-primary`. Applies to `cssVar` and `toCss`. */
  readonly cssPrefix?: string;
  /**
   * Builds the URL each theme image is served from, given its saved-icon name (`theme-<theme>-<slot>`),
   * e.g. `name => \`/api/icons/custom/${name}\``. It must return a same-origin path. Without it, `toCss`
   * leaves images out.
   */
  readonly imageUrl?: ImageUrlBuilder;
  readonly limits?: Partial<ThemeLimits>;
  /** Receives the one-time developer warning about the built-in fallback. Defaults to `console.warn`. */
  readonly logger?: EngineLogger;
}

interface ConsoleLike {
  warn(...data: unknown[]): void;
}

function defaultLogger(): EngineLogger {
  const console = (globalThis as { readonly console?: ConsoleLike }).console;
  return { warn: (message: string): void => console?.warn(message) };
}

/** Storage and synchronous lookups shared by `ThemeEngine` (parses themes) and `ThemeRuntime` (loads snapshots). */
export abstract class ThemeRegistry<TTokens extends TokenContract> {
  protected readonly contract: ThemeContract<TTokens>;
  protected readonly cssPrefix: string | undefined;
  protected readonly imageUrl: ImageUrlBuilder | undefined;
  protected readonly limits: ThemeLimits;
  readonly #defaultTheme: string | undefined;
  readonly #logger: EngineLogger;
  readonly #themes = new Map<string, Theme<TTokens>>();
  readonly #protected = new Set<string>();
  #fallback: Theme<TTokens> | undefined;
  #fallbackWarned = false;

  protected constructor(options: ThemeRegistryOptions<TTokens>) {
    assertPrefix(options.cssPrefix);
    if (options.defaultTheme !== undefined && !THEME_NAME_PATTERN.test(options.defaultTheme)) {
      throw new ThemeConfigError(`defaultTheme ${JSON.stringify(options.defaultTheme)} is not a valid theme name.`);
    }
    const limits: ThemeLimits = { ...DEFAULT_LIMITS, ...options.limits };
    for (const [key, value] of Object.entries(limits)) {
      if (!Number.isInteger(value) || value < 1) {
        throw new ThemeConfigError(`limits.${key} must be a positive integer.`);
      }
    }
    this.contract = options.contract;
    this.#defaultTheme = options.defaultTheme;
    this.cssPrefix = options.cssPrefix;
    if (options.imageUrl !== undefined && typeof options.imageUrl !== 'function') {
      throw new ThemeConfigError('imageUrl must be a function.');
    }
    this.imageUrl = options.imageUrl;
    this.limits = Object.freeze(limits);
    this.#logger = options.logger ?? defaultLogger();
  }

  /** Whether a theme with this name is loaded. Lookups for missing names fall back instead of failing. */
  public has(name: string): boolean {
    return this.#themes.has(name);
  }

  /** Names of loaded themes, sorted. */
  public names(): readonly string[] {
    return [...this.#themes.keys()].sort();
  }

  /** Whether a loaded theme was marked `protected` (it can't be replaced or unloaded). */
  public isProtected(name: string): boolean {
    return this.#protected.has(name);
  }

  /** Removes a theme. Returns `false` if it isn't loaded or is protected. */
  public unload(name: string): boolean {
    if (this.#protected.has(name)) {
      return false;
    }
    return this.#themes.delete(name);
  }

  /** The named theme, else the default theme, else the built-in neutral fallback. */
  public getTheme(name: string): Theme<TTokens> {
    const theme = this.#themes.get(name) ?? (this.#defaultTheme === undefined ? undefined : this.#themes.get(this.#defaultTheme));
    return theme ?? this.fallback();
  }

  public getToken<TPath extends TokenPath<TTokens>>(name: string, path: TPath, input?: ThemeInput): TTokens[TPath] {
    return this.getTheme(name).get(path, input);
  }

  public getTokens<const TPaths extends readonly TokenPath<TTokens>[]>(
    name: string,
    paths: TPaths,
    input?: ThemeInput,
  ): TokenSelection<TTokens, TPaths> {
    const resolved = this.getTheme(name).resolve(input);
    const selection: Record<string, TokenValue> = {};
    for (const path of paths) {
      if (!this.contract.has(path)) {
        throw new UnknownTokenError(path);
      }
      selection[path] = resolved[path];
    }
    return Object.freeze(selection) as TokenSelection<TTokens, TPaths>;
  }

  /** The stored theme itself, without fallback. */
  protected stored(name: string): Theme<TTokens> | undefined {
    return this.#themes.get(name);
  }

  protected store(name: string, theme: Theme<TTokens>, isProtected: boolean): void {
    this.#themes.set(name, theme);
    if (isProtected) {
      this.#protected.add(name);
    }
  }

  /** Reports a bad theme name or an attempt to replace a protected theme. Returns whether the name is usable. */
  protected checkName(name: string, bag: DiagnosticBag, replacing: boolean): boolean {
    if (!THEME_NAME_PATTERN.test(name)) {
      bag.error({ code: 'invalid-theme-name', message: `Theme name ${quote(name)} must be 1-64 letters, digits, "_" or "-".` });
      return false;
    }
    if (replacing && this.#protected.has(name)) {
      bag.error({ code: 'protected-theme', message: `Theme ${quote(name)} is protected and cannot be replaced.` });
      return false;
    }
    return true;
  }

  protected defaultFile(name: string): string {
    return `${THEME_NAME_PATTERN.test(name) ? name : 'theme'}.json`;
  }

  private fallback(): Theme<TTokens> {
    this.#fallback ??= createFallbackTheme(this.contract, this.cssPrefix, this.imageUrl);
    if (!this.#fallbackWarned) {
      this.#fallbackWarned = true;
      const hint =
        this.#defaultTheme === undefined
          ? 'No defaultTheme is set'
          : `The default theme ${JSON.stringify(this.#defaultTheme)} is not loaded`;
      this.#logger.warn(`[theme-engine] ${hint}; using the built-in neutral fallback theme. Load a default theme to fix this.`);
    }
    return this.#fallback;
  }
}
