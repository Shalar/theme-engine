import { ThemeConfigError } from '../errors/errors.js';
import {
  DTCG_TYPE_OF,
  type ColorTokenPath,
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

export interface ContrastPair<TPath extends string = string> {
  readonly foreground: TPath;
  readonly background: TPath;
  /** Overrides the contract's `minContrast` for this pair. */
  readonly minRatio?: number;
}

export const COLOR_SCHEMES = ['light', 'dark', 'normal'] as const;

export interface ContractOptions<TColorPath extends string, TIdPath extends string = string> {
  /**
   * An ID token whose IDs are `light`, `dark` or `normal`. When set, `toCss` also writes
   * `color-scheme: <value>;` in each rule, so native controls and scrollbars follow the theme.
   */
  readonly colorScheme?: TIdPath;
  /** Foreground and background pairs that `load` checks for contrast. */
  readonly contrastPairs?: readonly ContrastPair<TColorPath>[];
  /** Default minimum ratio. Defaults to 4.5 (WCAG AA, normal text). */
  readonly minContrast?: number;
}

type IdPathsOf<TSpecs extends TokenSpecMap> = {
  [P in keyof TSpecs & string]: TSpecs[P]['kind'] extends 'id' ? P : never;
}[keyof TSpecs & string];

type ColorPathsOf<TSpecs extends TokenSpecMap> = {
  [P in keyof TSpecs & string]: TSpecs[P]['kind'] extends 'color' ? P : never;
}[keyof TSpecs & string];

interface ResolvedPair {
  readonly foreground: string;
  readonly background: string;
  readonly minRatio: number;
}

/** The app's allowlist of token paths and types. Create it with `defineContract`. */
export class ThemeContract<TTokens extends TokenContract> {
  public readonly paths: readonly TokenPath<TTokens>[];
  public readonly contrastPairs: readonly ResolvedPair[];
  /** The ID token that sets `color-scheme`, if any. */
  public readonly colorScheme: string | undefined;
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
    this.paths = Object.freeze(entries.map(([path]) => path));
    const minContrast = options.minContrast ?? DEFAULT_MIN_CONTRAST;
    ThemeContract.assertRatio('minContrast', minContrast);
    this.contrastPairs = Object.freeze(
      (options.contrastPairs ?? []).map((pair) => {
        for (const path of [pair.foreground, pair.background]) {
          if (this.specs.get(path)?.kind !== 'color') {
            throw new ThemeConfigError(`Contrast pair token "${path}" must be a declared color token.`);
          }
        }
        const minRatio = pair.minRatio ?? minContrast;
        ThemeContract.assertRatio(`minRatio for ${pair.foreground}/${pair.background}`, minRatio);
        return Object.freeze({ foreground: pair.foreground, background: pair.background, minRatio });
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
  options: ContractOptions<ColorPathsOf<TSpecs>, IdPathsOf<TSpecs>> = {},
): ThemeContract<TokensOf<TSpecs>> {
  return ThemeContract.create(specs, options);
}

export type ContractTokens<TContract> = TContract extends ThemeContract<infer TTokens> ? TTokens : never;
export type { ColorTokenPath };
