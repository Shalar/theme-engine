/** Limits applied to every theme document. All are inclusive maximums. */
export interface ThemeLimits {
  /** Approximate size of the document in characters (keys, strings and 8 per other value). */
  readonly maxBytes: number;
  /** Object and array nesting depth. */
  readonly maxDepth: number;
  /** Total number of JSON values. */
  readonly maxNodes: number;
  readonly maxStringLength: number;
  /** Tokens per variant after inheritance. */
  readonly maxTokens: number;
  /** Longest chain of references from one token, counted in hops. */
  readonly maxReferenceDepth: number;
  /** Variant combinations across all modifiers. */
  readonly maxVariants: number;
}

export const DEFAULT_LIMITS: ThemeLimits = Object.freeze({
  maxBytes: 256 * 1024,
  maxDepth: 32,
  maxNodes: 20_000,
  maxStringLength: 256,
  maxTokens: 1_000,
  maxReferenceDepth: 8,
  maxVariants: 16,
});
