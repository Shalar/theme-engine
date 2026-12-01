# Changelog

## 0.2.2

- First release published from GitHub Actions with npm trusted publishing (provenance attached).
- The parser notes are now docs/DESIGN.md. No code changes.

## 0.2.1

First public release on npmjs.

- Licensed under MIT (previously unlicensed); adds LICENSE, repository, homepage, issue links and keywords.
- `publishConfig` no longer points at a private registry; the package is published with `access: public`.
- Requires Node 22 or later (Node 20 has reached end of life).
- The README explains why `@terrazzo/parser` stays pinned to an exact version.

## 0.2.0

Security-first hardening for themes from third parties that an admin may install without reading.

### Security
- **Diagnostics are inert.** Theme text in messages is escaped (`\u003c`), pointers are percent-encoded, and every diagnostic field is printable ASCII with no `<`, `>`, `&` or backtick. 0.1.0 repeated rejected values unescaped, which could inject markup into an admin screen that renders errors as HTML.
- **No `Object.prototype` names.** Keys and token values named after `Object.prototype` members (`toString`, `valueOf`, `hasOwnProperty`, …) are rejected.
- **Values are shape-checked before parsing**, including color space and unit. Parser crashes (Terrazzo throws on `$value: null`, for example) now return a `parser-error` diagnostic instead of throwing.
- **`contrast: 'reject'`** (engine-wide or per load) refuses themes whose declared pairs fall below their ratio.
- **`protected` themes** can't be replaced or unloaded, for built-ins.
- **Circular inheritance** is rejected.
- **`Theme` construction:** apps can no longer create a `Theme` directly; the constructor needs a private token.
- **Property-based fuzz tests** (fast-check) cover the full engine and the runtime.

### Added
- `validate(name, source, options)`: every check `load` does, without storing; returns a previewable theme.
- `names()` and `isProtected(name)`.
- `dependents` in load results: themes that extend a reloaded base are rebuilt, and a failed rebuild keeps the old version.
- `colorScheme` contract option: `toCss` writes `color-scheme` from an ID token (`light`, `dark` or `normal`).
- `Theme.toSnapshot()`, `Theme.modifiers`, and value `toJSON()` methods.
- `@diademwom/theme-engine/runtime`: `ThemeRuntime.loadSnapshot()` validates and serves snapshots without the parser (about 10 KiB gzip).
- Bundle size budgets in `npm run size`.

### Changed
- `unload(name)` returns a boolean (`false` if the theme isn't loaded or is protected).
- `ContrastWarning.severity` is `'warning' | 'error'`.
- Reference cycle messages read `{a} references {b} references {a}`.

## 0.1.0

First release: contract, DTCG 2025.10 loading with variants and inheritance, typed lookups, CSS output, contrast warnings, fallback theme and safety rules.
