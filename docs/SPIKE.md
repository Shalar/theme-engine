# Parser spike: @terrazzo/parser 2.10.0

Run on 2026-11-25 with Node 26.13.1 and headless Chromium 158 (Playwright 1.65.0). The spike scripts lived in a scratch directory; everything they showed is now covered by the test suite.

## Result

Terrazzo works as the parser. It parses an in-memory DTCG document in Node and in a real browser, resolves aliases, and validates values. It also never reads a file or makes a request when given a `req` function that refuses. The handoff's fallback, TokiForge, wasn't needed. (Its npm package is `@tokiforge/core`; there is no unscoped `tokiforge` package.)

## Checks

| Check | Outcome |
|---|---|
| Parse an in-memory string with a synthetic `file:///` URL in Node | Works. `parse([{ filename, src }], { config, logger, req })`, with config from `defineConfig({}, { cwd: new URL('file:///…/') })`. |
| Same in a browser | Works in Chromium 158; results match Node. |
| DTCG 2025.10 resolver format (sets, modifiers, `resolutionOrder`) | Works: `result.resolver.apply({ mode: 'dark' })` returns each variant, and repeated calls are cached (about 0.5 µs each). The engine doesn't use it; see "Deviations". |
| `$ref` to a file or URL | Every external load goes through the `req` option, including `$ref`s nested inside `$extensions`. The engine passes a `req` that always rejects, and its own pre-scan rejects such references before Terrazzo sees them. |
| Reference cycle | Rejected immediately ("Circular alias detected."). |
| Missing reference | Rejected ("Could not resolve alias {x}."). |
| Wrong value type | Rejected by Terrazzo's built-in lint rules, e.g. `core/valid-color`, `core/valid-dimension`. |
| Error locations | Errors carry a source node with a character offset, but no token path. The engine maps offsets back to paths itself (`src/parse/serialize.ts`). |

## Terrazzo limits found

1. **Alias chains slow down sharply as they get longer.** A 50-token chain took 37 ms, but a 200-token chain took about 1 s. The engine checks the reference graph itself before calling Terrazzo, and limits chains to 8 hops by default. Themes can only contain tokens the contract declares, so the work per variant is bounded by the contract's size.
2. **Deep nesting overflows the stack.** A document nested 5,000 levels deep throws `RangeError: Maximum call stack size exceeded`. The engine's pre-scan walks the input iteratively and stops at a nesting depth of 32.
3. **`__proto__` keys are silently dropped**, not rejected. The engine's pre-scan rejects them, along with `constructor` and `prototype`.
4. **The default `req` lazily imports `node:fs/promises`.** The code never runs because the engine always passes its own `req`, but browser bundlers still see the import. Mark `node:*` as external, as esbuild needs (`--external:node:*`). Vite already handles it; the browser tests ran without warnings.
5. **colorjs.io (a Terrazzo dependency) declares `/// <reference lib="dom">`**, which brings DOM types into any TypeScript program that imports Terrazzo. tsconfig can't switch this off, so an ESLint `no-restricted-globals` rule keeps DOM and Node-only globals out of `src/`.
6. **String colors (`"#ff0000"`) are rejected**, as the 2025.10 format requires: colors must be objects with `colorSpace` and `components`.
7. **Some errors have no source node**, such as "Invalid dimension: undefined" inside a shadow. The engine attributes them to a token only when every other error in the same batch names that one token.
8. **The documented API differs from the README.** The README mentions `build()`, but the engine doesn't need it. Types come from the installed 2.10.0 declarations, which the engine follows. The version is pinned exactly.
9. **The parser crashes on some invalid values instead of reporting them** (found by fuzzing in 0.2.0). For example, `$value: null` throws a `TypeError`. So does a color space named after an `Object.prototype` member such as `"toString"`, because Terrazzo looks the name up on a plain object. The engine now checks each value's top-level shape, color space and unit before parsing, and rejects `Object.prototype` names everywhere. Any remaining crash becomes a `parser-error` diagnostic instead of an exception. The fuzz tests treat a `parser-error` as a failure, so a new crash shows up in CI.

## Deviations from the handoff

- **The engine evaluates the resolver document itself and hands Terrazzo one merged token tree per variant.** The resolver format is the handoff's chosen document shape and is supported as specified (inline sets and modifiers, `#/sets/…` and `#/modifiers/…` references). The reason is inheritance: a child theme's layers have to be applied after all of its base's layers, and Terrazzo's resolver can't express a modifier that appears in two places in `resolutionOrder`. Evaluating it in the engine also gives every diagnostic a token path. Terrazzo still parses, validates and resolves aliases for every variant.
- **Only inline sources are supported.** A `sources` entry that points to another file is rejected, because themes have to be self-contained. Group `$extends` and `$ref` inside token values are also rejected as unsupported, rather than silently ignored.
- **The CSS prefix is an engine option (`cssPrefix`)**, not a `toCss` option, so that `cssVar` and `toCss` always agree. `toCss` keeps the `selector` option.
- **Package scope is `@diademwom`**, not `@diadem`, to match the existing Verdaccio mapping in `~/.npmrc`.
- **ID tokens use DTCG `$type: "string"`.** DTCG has no ID type, so the contract restricts the allowed values.

## Bundle size

Browser ESM bundle of `dist/index.js` (esbuild 0.28.2, minified, `node:*` external). Run `npm run size` to measure it again.

| Bundle | Minified | Gzip |
|---|---|---|
| Runtime entry (`/runtime`, snapshots, no parser) | 26.7 KiB | 9.8 KiB |
| Engine and @terrazzo/parser | 213.0 KiB | 70.3 KiB |
| Engine only (Terrazzo external) | 43.6 KiB | 14.8 KiB |

Figures are for 0.2.0; `npm run size` enforces budgets of 11 KiB (runtime) and 75 KiB (full engine).

Most of the Terrazzo share is the parser itself (about 71 KiB), colorjs.io (about 55 KiB) and momoa (about 29 KiB). That's far above TokiForge's advertised 3 KB, which is the cost of full DTCG validation. For browser use, the runtime entry (added in 0.2.0) loads snapshots from `Theme.toSnapshot()` without shipping the parser.
