# Design notes

Why `@diademwom/theme-engine` works the way it does: why it uses `@terrazzo/parser` 2.10.0 (pinned exactly), which of the parser's limits it guards against, and where it departs from the parser's own resolver. Everything here is covered by the test suite, including fuzz tests.

## The parser

Terrazzo parses an in-memory DTCG document in Node and in a real browser (Chromium), resolves aliases and validates values. Given a `req` function that refuses, it never reads a file or makes a request. The engine always passes one.

## What the parser was checked for

| Check | Outcome |
|---|---|
| Parse an in-memory string with a synthetic `file:///` URL in Node | Works. `parse([{ filename, src }], { config, logger, req })`, with config from `defineConfig({}, { cwd: new URL('file:///…/') })`. |
| Same in a browser | Works in Chromium 158; results match Node. |
| DTCG 2025.10 resolver format (sets, modifiers, `resolutionOrder`) | Works: `result.resolver.apply({ mode: 'dark' })` returns each variant, and repeated calls are cached (about 0.5 µs each). The engine doesn't use it; see "Design choices". |
| `$ref` to a file or URL | Every external load goes through the `req` option, including `$ref`s nested inside `$extensions`. The engine passes a `req` that always rejects, and its own pre-scan rejects such references before Terrazzo sees them. |
| Reference cycle | Rejected immediately ("Circular alias detected."). |
| Missing reference | Rejected ("Could not resolve alias {x}."). |
| Wrong value type | Rejected by Terrazzo's built-in lint rules, e.g. `core/valid-color`, `core/valid-dimension`. |
| Error locations | Errors carry a source node with a character offset, but no token path. The engine maps offsets back to paths itself (`src/parse/serialize.ts`). |

## Parser limits the engine works around

1. **Alias chains slow down sharply as they get longer.** A 50-token chain took 37 ms, but a 200-token chain took about 1 s. The engine checks the reference graph itself before calling Terrazzo, and limits chains to 8 hops by default. Themes can only contain tokens the contract declares, so the work per variant is bounded by the contract's size.
2. **Deep nesting overflows the stack.** A document nested 5,000 levels deep throws `RangeError: Maximum call stack size exceeded`. The engine's pre-scan walks the input iteratively and stops at a nesting depth of 32.
3. **`__proto__` keys are silently dropped**, not rejected. The engine's pre-scan rejects them, along with `constructor` and `prototype`.
4. **The default `req` lazily imports `node:fs/promises`.** The code never runs because the engine always passes its own `req`, but browser bundlers still see the import. Mark `node:*` as external, as esbuild needs (`--external:node:*`). Vite already handles it; the browser tests run without warnings.
5. **colorjs.io (a Terrazzo dependency) declares `/// <reference lib="dom">`**, which brings DOM types into any TypeScript program that imports Terrazzo. tsconfig can't switch this off, so an ESLint `no-restricted-globals` rule keeps DOM and Node-only globals out of `src/`.
6. **String colors (`"#ff0000"`) are rejected**, as the 2025.10 format requires: colors must be objects with `colorSpace` and `components`.
7. **Some errors have no source node**, such as "Invalid dimension: undefined" inside a shadow. The engine attributes them to a token only when every other error in the same batch names that one token.
8. **The documented API differs from the README.** The README mentions `build()`, but the engine doesn't need it. Types come from the installed 2.10.0 declarations, which the engine follows. The version is pinned exactly.
9. **The parser crashes on some invalid values instead of reporting them** (found by fuzzing in 0.2.0). For example, `$value: null` throws a `TypeError`. So does a color space named after an `Object.prototype` member such as `"toString"`, because Terrazzo looks the name up on a plain object. The engine now checks each value's top-level shape, color space and unit before parsing, and rejects `Object.prototype` names everywhere. Any remaining crash becomes a `parser-error` diagnostic instead of an exception. The fuzz tests treat a `parser-error` as a failure, so a new crash shows up in CI. That is how the next one was found in 0.3.0: Terrazzo also throws when `null` is a field of a composite value (a shadow's `color`, a border's `width`, a typography `fontSize`, a gradient stop's `position`). DTCG never uses `null`, so the engine now refuses it anywhere inside a `$value` and points to where it is.

## Design choices

- **The engine evaluates the resolver document itself and hands Terrazzo one merged token tree per variant.** The DTCG resolver format is the theme document's shape and is supported as specified (inline sets and modifiers, `#/sets/…` and `#/modifiers/…` references). The reason is inheritance: a child theme's layers have to be applied after all of its base's layers, and Terrazzo's resolver can't express a modifier that appears in two places in `resolutionOrder`. Evaluating it in the engine also gives every diagnostic a token path. Terrazzo still parses, validates and resolves aliases for every variant.
- **Only inline sources are supported.** A `sources` entry that points to another file is rejected, because themes have to be self-contained. Group `$extends` and `$ref` inside token values are also rejected as unsupported, rather than silently ignored.
- **The CSS prefix is an engine option (`cssPrefix`)**, not a `toCss` option, so that `cssVar` and `toCss` always agree. `toCss` keeps the `selector` option.
- **ID tokens use DTCG `$type: "string"`.** DTCG has no ID type, so the contract restricts the allowed values.
- **Gradient shape and angle are sibling tokens.** A DTCG 2025.10 `gradient` is only a list of `{ color, position }` stops. Rather than put linear/radial and the angle in `$extensions` (which other tools ignore) or fix them in the contract (which would stop themes choosing), the contract links each gradient token to an ID token (`linear`/`radial`) and an angle token (DTCG `number`). All three are plain, typed DTCG tokens that can vary by mode, and the engine combines them into one CSS value. Terrazzo parses and lints gradients itself (`core/valid-gradient`), and resolves aliases inside stops.
- **Images are named, never located, by themes.** An image token's value is a fixed slot (`backdrop` or `icon`) or `none`, and image tokens can't be aliases. The engine records which theme supplied the value (the *owner*, so inherited images keep their base's name), and builds the name `theme-<owner>-<slot>[-<mode>]`. Per-mode images are limited to `-light` and `-dark`, so every name parses one way from the right (the last segment is a slot or a mode, and a mode always follows a slot) and two themes' names can't collide. The mode suffix is only part of the name, not tied to a modifier, so single-mode themes and shared icons use the plain slot. Only the app's `imageUrl` turns a name into a URL, and the engine checks that URL before it reaches `url("…")`. Theme text never appears in a URL.
- **A modifier's contexts come from the last theme that declares it.** In 0.3.0 a child's contexts were merged with its base's, so a child could never drop a mode. Now a child that declares `mode` with only `dark` is dark-only; the base's tokens for `dark` still apply through the normal layer order. A child that doesn't declare the modifier keeps the base's contexts. Modifier order stays first-seen, so variant order doesn't change.
- **Image owners need lowercase names.** Theme names allow uppercase and `_`, but saved-icon names don't, so a theme that owns an image must have a lowercase name. Other themes keep the wider rule.

## Theme bundles

Bundles are `.zip` files because they come from repositories, the way apt packages do: one file per version, with a sha256 in a signed index. Zip readers have a long history of attacks, so `src/bundle/zip.ts` is a small reader written for this one job, rather than a general-purpose unzipper:

- **Nothing touches the disk.** That rules out path traversal ("zip slip") and symlink attacks by construction. Names are also checked against an exact allowlist, so nothing unexpected is returned.
- **The central directory is the source of truth, and the local headers must agree with it.** That covers name, method and encryption flags. Entries must fill the archive in order from byte 0 to the central directory, leaving room only for a declared data descriptor. Prepended data (self-extracting or polyglot files) and hidden bytes between entries are refused, so two zip readers can't see different contents.
- **Inflation is bounded on real output.** The DEFLATE stream is fed to fflate's streaming `Inflate` 256 bytes at a time. One step can produce at most about 260 KiB, and the reader stops as soon as the output passes the entry's declared size or limit. Declared sizes are checked before inflating, and output sizes and CRC-32s after.
- **Refused outright:** encryption, ZIP64, multi-part archives, and compression other than stored and DEFLATE. Bundles are small, so none of these is needed.
- **Images:** the type comes from the bytes (icon-resolver's `sniffImageType`) and must match the extension. Raster images have their pixel size read from the header and capped (an 8192 px side), since a small PNG can decode to gigabytes. SVGs go through icon-resolver's `prepareSvg`, then its strict check runs again. These are the same checks Calomir applies to icons it fetches.
- **Checked images are branded.** `CheckedImage` can only be built by `readThemeBundle` (a private symbol, as with `Theme`). So `load` can't be given bytes that skipped the checks, and the engine and runtime entries never load the zip or image code (`npm run size` enforces this).

Tested against bundles from fflate, Info-ZIP (`zip -X`) and Python's `zipfile` (seekable and streamed, the latter with data descriptors).

## Bundle size

Browser ESM bundle of `dist/index.js` (esbuild 0.28.2, minified, `node:*` external). Run `npm run size` to measure it again.

| Bundle | Minified | Gzip |
|---|---|---|
| Runtime entry (`/runtime`, snapshots, no parser) | 26.7 KiB | 9.8 KiB |
| Engine and @terrazzo/parser | 213.0 KiB | 70.3 KiB |
| Engine only (Terrazzo external) | 43.6 KiB | 14.8 KiB |

Figures are for 0.2.0. In 0.3.0 the runtime is 11.9 KiB and the full engine 73.3 KiB (gzip), after gradients, angles, images and the backdrop option. `npm run size` enforces budgets of 12.5 KiB (runtime) and 75 KiB (full engine). The bundle entry is server-only and isn't budgeted.

Most of the Terrazzo share is the parser itself (about 71 KiB), colorjs.io (about 55 KiB) and momoa (about 29 KiB). That's the cost of full DTCG validation. For browser use, the runtime entry (added in 0.2.0) loads snapshots from `Theme.toSnapshot()` without shipping the parser.
