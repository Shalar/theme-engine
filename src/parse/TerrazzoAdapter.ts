import { defineConfig, Logger, parse, type LogEntry } from '@terrazzo/parser';
import { ThemeEngineInternalError } from '../errors/errors.js';
import { pathAtOffset, serializeTokens, type SerializableToken } from './serialize.js';

/** A parsed token, reduced to plain data. Terrazzo's own types stay inside this file. */
export interface ParsedToken {
  readonly path: string;
  readonly type: string | undefined;
  readonly value: unknown;
}

export interface ParserFailure {
  readonly message: string;
  readonly tokenPath: string | undefined;
}

export type ParseOutcome =
  | { readonly ok: true; readonly tokens: ReadonlyMap<string, ParsedToken> }
  | { readonly ok: false; readonly failures: readonly ParserFailure[] };

type UrlConstructor = new (href: string) => { readonly href: string };

/** Thrown by the capturing logger to stop the parser; never escapes this file. */
class ParserStop extends Error {
  public constructor() {
    super('Parser stopped after reporting errors.');
  }
}

/** Collects Terrazzo's log entries instead of printing them. */
class CapturingLogger extends Logger {
  public readonly failures: { readonly message: string; readonly offset: number | undefined }[] = [];

  public constructor() {
    super({ level: 'silent' });
  }

  public override error(...entries: LogEntry[]): void {
    for (const entry of entries) {
      if (entry.group === 'lint' && entry.node === undefined && /^\d+ errors?$/.test(entry.message)) {
        continue;
      }
      this.failures.push({ message: entry.message, offset: entry.node?.loc.start.offset });
    }
    throw new ParserStop();
  }

  public override warn(): void {
    // Deprecation notices are not actionable for theme authors; validation errors arrive via error().
  }
}

const VIRTUAL_ROOT = 'file:///theme-engine/';

/** Wraps @terrazzo/parser 2.10 for in-memory, offline parsing. */
export class TerrazzoAdapter {
  private readonly urlConstructor: UrlConstructor;
  private config: ReturnType<typeof defineConfig> | undefined;

  public constructor() {
    const candidate = (globalThis as { readonly URL?: UrlConstructor }).URL;
    if (candidate === undefined) {
      throw new ThemeEngineInternalError('The global URL class is required.', undefined);
    }
    this.urlConstructor = candidate;
  }

  public async parseTokens(tokens: Iterable<SerializableToken>): Promise<ParseOutcome> {
    const { src, ranges } = serializeTokens(tokens);
    const logger = new CapturingLogger();
    const filename = new this.urlConstructor(`${VIRTUAL_ROOT}theme.json`);
    this.config ??= defineConfig({}, { cwd: new this.urlConstructor(VIRTUAL_ROOT) as URL });
    try {
      const result = await parse([{ filename: filename as URL, src }], {
        config: this.config,
        logger,
        req: TerrazzoAdapter.denyRequest,
      });
      const parsed = new Map<string, ParsedToken>();
      for (const [id, token] of Object.entries(result.tokens)) {
        parsed.set(id, { path: id, type: token.$type, value: token.$value });
      }
      return { ok: true, tokens: parsed };
    } catch (error: unknown) {
      if (error instanceof ParserStop || logger.failures.length > 0) {
        const located = logger.failures.map((failure) => ({
          message: failure.message,
          tokenPath: failure.offset === undefined ? undefined : pathAtOffset(ranges, failure.offset),
        }));
        // Some Terrazzo errors carry no source node. When the rest of the batch names a single token,
        // they are details about that token.
        const paths = new Set(located.flatMap((failure) => (failure.tokenPath === undefined ? [] : [failure.tokenPath])));
        const [onlyPath] = paths;
        return {
          ok: false,
          failures: located.map((failure) => ({ message: failure.message, tokenPath: failure.tokenPath ?? (paths.size === 1 ? onlyPath : undefined) })),
        };
      }
      // The input already passed the pre-scan and the engine's own checks, so any other parser crash
      // (seen: TypeErrors on unusual values) is caused by theme content. Report it; never throw.
      if (error instanceof Error) {
        return { ok: false, failures: [{ message: 'The parser could not read this theme.', tokenPath: undefined }] };
      }
      throw new ThemeEngineInternalError('The token parser threw a non-error value.', error);
    }
  }

  /** Themes are self-contained: the parser may never read files or make network requests. */
  private static readonly denyRequest = (url: { readonly href: string }): Promise<string> =>
    Promise.reject(new Error(`External reference blocked: ${url.href}`));
}
