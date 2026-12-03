# Changelog

## 0.4.0

Light and dark modes can have their own images, and themes can have a single mode.

### Added
- **Per-mode images:** image tokens also accept `"backdrop-light"`, `"backdrop-dark"`, `"icon-light"` and `"icon-dark"`. They are stored as `theme-<theme>-<slot>-<mode>` (e.g. `theme-ocean-backdrop-dark`). The plain slot names stay, for single-mode themes and images shared by both modes. `ImageValue`, `CheckedImage` and `ThemeImage` gain `mode`, and `CheckedImage` gains `file` (`backdrop-dark`). Snapshots carry `mode` for per-mode images.
- **Bundles** may hold `backdrop-light.*`, `backdrop-dark.*`, `icon-light.*` and `icon-dark.*` beside the plain files: at most one file per name, up to six images.
- **`themeImageNames(theme)`** lists every image name a theme can own, for deleting them after `unload` without a prefix match (which would also match a theme named `<theme>-…`).
- Exports `IMAGE_MODES`, `ImageMode` and `imageFile`.

### Changed
- **Single-mode themes and inheritance:** a theme that declares a modifier defines that modifier's contexts and default. A child declaring `mode` with only `dark` is now dark-only, instead of also inheriting its base's `light`. A child that doesn't declare the modifier still keeps all of the base's modes.
- Default bundle size limit raised from 3 MiB to 6 MiB, and the entry limit is now 7 (`theme.json` plus six images).
- `imageName(owner, slot, mode?)` takes an optional mode.

## 0.3.0

Themes can carry a backdrop image, an icon and gradient backgrounds (Shalar/theme-engine#1).

### Added
- **Gradients:** `token.gradient({ shape, angle })` (DTCG `gradient`, 2 to 16 stops, aliases allowed in stops), linked to an ID token (`linear`/`radial`) and the new `token.angle()` (DTCG `number`, 0 to 360). CSS is `linear-gradient(135deg, …)` or `radial-gradient(…)`.
- **Contrast against gradients:** a contrast pair's `background` may be a gradient. Text is checked against every stop, and translucent stops are composited over the pair's `under` color first. Findings name the stop (`ContrastWarning.stop`).
- **Images:** `token.image('backdrop' | 'icon')`. Themes set the slot name or `"none"`; values are `ImageValue`s named `theme-<theme>-<slot>`. Engine and runtime option `imageUrl` turns names into checked same-origin URLs for `toCss`.
- **Backdrop:** contract option `backdrop: { image, layout, tileSize, gradient }`. `toCss` writes `--backdrop-layers` (image over gradient), `--backdrop-repeat`, `--backdrop-size` and `--backdrop-position`. Layouts are `tile`, `cover` and `contain`, and each can differ per mode.
- **Theme bundles:** a new server-side entry, `@diademwom/theme-engine/bundle`. `readThemeBundle(zip)` unpacks a `.zip` (`theme.json`, `backdrop.*`, `icon.*`) in memory, with strict archive rules, zip-bomb and image-size limits, and icon-resolver's image and SVG checks.
- **Installing images:** `load` and `validate` take `images` (from `readThemeBundle`, or `'installed'` for already-stored images). Results gain `images` (to store) and `staleImages` (to delete; images that a theme extending this one still uses are never listed). `imagesInUse()` lists every image a loaded theme uses, for cleaning up after `unload`. New diagnostic codes: `invalid-bundle`, `invalid-image`, `missing-image` and `unused-image`.

### Fixed
- **Parser crash on `null` fields (also in 0.2.x).** A `null` inside a shadow, border, typography or gradient value (e.g. `{ "color": null, … }`) made Terrazzo throw. It came back as a `parser-error` rather than saying what was wrong. `null` anywhere in a `$value` is now refused before parsing, as `invalid-value` with a pointer to it. Found by the fuzz tests in CI.

### Changed
- Runtime size budget raised from 11 to 12.5 KiB gzip (now 11.9 KiB).
- New dependencies, both pinned exactly and used only by the bundle entry: `@diademwom/icon-resolver` 0.3.4 and `fflate` 0.8.3.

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
