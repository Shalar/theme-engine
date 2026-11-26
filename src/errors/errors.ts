/** Base class for every error this module throws. Invalid theme content is never thrown; it is reported as diagnostics. */
export class ThemeEngineError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** The contract or engine options passed by app code are invalid. */
export class ThemeConfigError extends ThemeEngineError {}

/** A token path that is not declared in the contract was requested (only reachable from untyped callers). */
export class UnknownTokenError extends ThemeEngineError {
  public readonly tokenPath: string;

  public constructor(tokenPath: string) {
    super(`Token ${JSON.stringify(tokenPath)} is not declared in the theme contract.`);
    this.tokenPath = tokenPath;
  }
}

/** A failure inside the engine or the parser that does not come from theme content. */
export class ThemeEngineInternalError extends ThemeEngineError {
  public readonly detail: unknown;

  public constructor(message: string, detail: unknown) {
    super(message);
    this.detail = detail;
  }
}
