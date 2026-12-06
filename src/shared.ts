// Exports shared by the full engine (index) and the parser-free runtime entry point.
export { BACKDROP_LAYOUTS, BACKDROP_PROPERTIES, COLOR_SCHEMES, defineContract, DEFAULT_MIN_CONTRAST, DEFAULT_NARROW_WIDTH, ThemeContract } from './contract/ThemeContract.js';
export type {
  BackdropLayout,
  BackdropOptions,
  ContractOptions,
  ContractTokens,
  ContrastPair,
  ResolvedBackdrop,
  ResolvedPair,
  TokenSpecMap,
  TokensOf,
} from './contract/ThemeContract.js';
export type { ImageUrlBuilder } from './css/CssWriter.js';
export { token } from './contract/tokenTypes.js';
export type {
  AngleSpec,
  BorderSpec,
  ColorSpec,
  ColorTokenPath,
  CssTokenPath,
  DimensionSpec,
  GradientSpec,
  GradientTokenPath,
  IdSpec,
  ImageSpec,
  NumberSpec,
  PositionSpec,
  ResolvedTokens,
  ShadowSpec,
  SpecValue,
  TokenContract,
  TokenKind,
  TokenPath,
  TokenSelection,
  TokenSpec,
  TokenValue,
  TypographySpec,
} from './contract/tokenTypes.js';
export type { ContrastWarning, Diagnostic, DiagnosticCode, DiagnosticSeverity } from './diagnostics.js';
export { averageColor, compositeColor, contrastRatio } from './contrast/wcag.js';
export { ThemeConfigError, ThemeEngineError, ThemeEngineInternalError, UnknownTokenError } from './errors/errors.js';
export { Theme } from './engine/Theme.js';
export type { CssOutputOptions, ThemeInput, ThemeModifier, ThemeSnapshot, ThemeVariant } from './engine/Theme.js';
export { THEME_NAME_PATTERN } from './engine/ThemeRegistry.js';
export type { EngineLogger, ThemeRegistry, ThemeRegistryOptions } from './engine/ThemeRegistry.js';

export { DEFAULT_LIMITS } from './safety/limits.js';
export type { ThemeLimits } from './safety/limits.js';
export * from './values/index.js';
