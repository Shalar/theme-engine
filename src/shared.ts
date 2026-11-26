// Exports shared by the full engine (index) and the parser-free runtime entry point.
export { COLOR_SCHEMES, defineContract, DEFAULT_MIN_CONTRAST, ThemeContract } from './contract/ThemeContract.js';
export type { ContractOptions, ContractTokens, ContrastPair, TokenSpecMap, TokensOf } from './contract/ThemeContract.js';
export { token } from './contract/tokenTypes.js';
export type {
  BorderSpec,
  ColorSpec,
  ColorTokenPath,
  CssTokenPath,
  DimensionSpec,
  IdSpec,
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
export { contrastRatio } from './contrast/wcag.js';
export { ThemeConfigError, ThemeEngineError, ThemeEngineInternalError, UnknownTokenError } from './errors/errors.js';
export { Theme } from './engine/Theme.js';
export type { CssOutputOptions, ThemeInput, ThemeModifier, ThemeSnapshot, ThemeVariant } from './engine/Theme.js';
export { THEME_NAME_PATTERN } from './engine/ThemeRegistry.js';
export type { EngineLogger, ThemeRegistry, ThemeRegistryOptions } from './engine/ThemeRegistry.js';

export { DEFAULT_LIMITS } from './safety/limits.js';
export type { ThemeLimits } from './safety/limits.js';
export * from './values/index.js';
