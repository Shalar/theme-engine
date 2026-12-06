# @diademwom/theme-engine

A security-first theme engine. It loads **untrusted, visual-only themes** written as [DTCG 2025.10](https://www.designtokens.org/) JSON, and turns them into typed token values and CSS custom properties. Themes are assumed to be hostile, including third-party themes that an administrator installs without reading.

- **Full engine** (`@diademwom/theme-engine`): parses and validates theme documents with [`@terrazzo/parser`](https://terrazzo.app/docs/reference/js-api/) 2.10.0. Use it on the server, or wherever themes are installed.
- **Runtime** (`@diademwom/theme-engine/runtime`, about 12 KiB gzip): loads snapshots that the full engine produced, without the parser, and serves the same lookups and CSS. Use it in the browser.
- **Bundles** (`@diademwom/theme-engine/bundle`, server only): unpacks and checks theme bundles, a `.zip` with the theme and its backdrop and icon images. See [Theme bundles](#theme-bundles-backdrops-and-icons).

The engine and runtime have no framework dependency and use no Node-only APIs. The bundle entry uses [`@diademwom/icon-resolver`](https://www.npmjs.com/package/@diademwom/icon-resolver)'s server-side image checks, which import Node built-ins. Storing and uploading themes and their images, remembering each user's theme, applying CSS to the page, and loading fonts are the app's job.

## Install

```sh
npm install @diademwom/theme-engine
```

ESM only. Requires Node 22 or later, or a modern browser. If you bundle the *full* engine for the browser, mark `node:*` as external, because Terrazzo contains a lazy `node:fs` import that this engine never calls. Vite handles this automatically; with esbuild, use `--external:node:*`. The runtime entry doesn't need this.

**Why `@terrazzo/parser` is pinned to an exact version.** The engine follows that version's declarations and behaviour (see [docs/DESIGN.md](docs/DESIGN.md)), and themes are treated as hostile, so a parser update is tested before it ships rather than picked up by a range. Parser fixes, security fixes included, arrive as theme-engine patch releases.

## Usage

### 1. Declare a contract

The contract is the allowlist of tokens your app reads. A theme must provide every declared token with the declared type, and nothing else. The TypeScript types are derived from it.

```ts
import { defineContract, ThemeEngine, token } from '@diademwom/theme-engine';

export const contract = defineContract(
  {
    'color.primary': token.color(),
    'color.text': token.color(),
    'color.surface': token.color(),
    'radius.card': token.dimension(),
    'shadow.card': token.shadow(),
    'border.card': token.border(),
    'brand.logo': token.id(['wave', 'sun', 'leaf']),
    scheme: token.id(['light', 'dark']),
    // Opt-in: 'type.body': token.typography(),
  },
  {
    contrastPairs: [{ foreground: 'color.text', background: 'color.surface' }],
    minContrast: 4.5, // the default (WCAG AA, normal text); a pair can set its own minRatio
    colorScheme: 'scheme', // optional: toCss also writes `color-scheme: light|dark`
  },
);

export const themes = new ThemeEngine({ contract, defaultTheme: 'default' });
```

Token kinds: `color`, `dimension`, `shadow`, `border`, `typography` (opt-in), `angle`, `gradient` and `image` (see [Backdrops](#7-backdrops-icons-and-gradients)), plus:

- **`token.id(ids)`**: one of the app's choices, such as a logo. Themes set the ID; the app maps it to its own asset. IDs have no CSS form unless declared `token.id(ids, { css: true })`, which also writes `--path: <id>` for CSS that can use it.
- **`token.number({ min, max })`**: a plain number in a range, such as an opacity (`$type: "number"`). CSS is a unitless number (`--card-opacity: 0.85`).
- **`token.position()`**: a point in a box as `"x% y%"` (each 0 to 100), such as a backdrop's focal point (`$type: "string"`, value `"70% 30%"`).

#### Contrast over translucent colours

A contrast pair's background can be translucent, like a 28% highlight. Say what it sits on with `under`, one colour or several, and the engine composites the background over each before measuring; the lowest ratio counts, and a warning names the `under` it was lowest over:

```ts
contrastPairs: [
  // Selected tabs: text on a tinted highlight, which appears on cards and on the page.
  { foreground: 'color.text', background: 'color.highlight', under: ['color.surface', 'color.background'] },
],
```

Without `under`, a background's alpha is ignored (it is treated as opaque). For checks of your own, such as text on glass laid over a backdrop, the same arithmetic is exported: `compositeColor(top, bottom)` lays one colour over another as browsers do, `averageColor(colors)` is roughly what a wide blur leaves, and `contrastRatio(foreground, background)` is the WCAG ratio.

### 2. Load themes

```ts
// Built-in themes: protected, so nothing can replace or unload them.
await themes.load('default', defaultThemeJson, { protected: true });

const result = await themes.load('ocean', oceanJson); // parsed JSON or a JSON string
if (!result.ok) {
  for (const error of result.errors) {
    console.error(`${error.file}${error.pointer ?? ''}: ${error.message}`); // e.g. ocean.json/color/primary/$value: …
  }
}

// A child theme overrides only part of another:
await themes.load('coral', coralJson, { extends: 'ocean' });
```

- **Invalid content is a normal result** (`ok: false`), never an exception. Reloading a name replaces the theme only if the new version is valid.
- **Reloading a base rebuilds its children.** `result.dependents` reports each rebuild; a child that no longer builds keeps its previous version.
- **A child keeps its base's modes unless it declares its own.** A child whose document declares a modifier (such as `mode`) defines that modifier's contexts and default: one declaring only `dark` is a dark-only theme and doesn't inherit the base's `light`, though the base's dark tokens still apply. List both (`"light": [], "dark": […]`) to keep both. A child that doesn't declare the modifier keeps all of the base's modes.
- **Loads run one at a time, in call order.** `names()` lists the loaded themes, and `unload(name)` returns `false` for a protected theme.

### 3. Installing third-party themes

Check a theme with `validate` before installing it. It runs every check `load` does and returns a previewable theme, but stores nothing:

```ts
const check = await themes.validate(name, uploadedJson, { contrast: 'reject' });
if (check.ok) {
  showPreview(check.theme.toCss()); // let the admin see exactly what they are installing
  await themes.load(name, uploadedJson, { contrast: 'reject' });
} else {
  showErrors(check.errors); // render as text; fields are escaped, but don't use innerHTML
}
```

`contrast: 'reject'` turns low-contrast warnings into errors, so a third-party theme can't make text unreadable. It can also be set for all loads with `new ThemeEngine({ contrast: 'reject', … })`.

### 4. Look up tokens

Lookups are synchronous reads from memory (about 130 ns each).

```ts
themes.getToken(user.themeName, 'color.primary', { mode: 'dark' }).toHex(); // '#66b3ff'
themes.getTokens(user.themeName, ['color.primary', 'radius.card']); // { 'color.primary': ColorValue, 'radius.card': DimensionValue }
themes.getToken(user.themeName, 'brand.logo'); // 'wave' | 'sun' | 'leaf': map it to your own asset
themes.getTheme(user.themeName).resolve({ mode: 'dark' }); // every token
```

An unknown path is a compile error. If a theme name isn't loaded, lookups use the default theme; `has(name)` lets you detect that case. If the default isn't loaded either, lookups use a built-in neutral fallback theme and log a one-time developer warning.

Use CSS variables for normal UI. Use `getToken` where CSS can't reach, such as charts, canvas drawing and emails.

### 5. Generate CSS

```ts
const theme = themes.getTheme('ocean');
theme.toCss();
// [data-theme="ocean"] { color-scheme: light; --color-primary: rgb(0 102 204); … }      default variant
// [data-theme="ocean"][data-mode="light"] { … }
// [data-theme="ocean"][data-mode="dark"] { color-scheme: dark; --color-primary: rgb(102 178.5 255); … }

theme.toCss({ selector: (variant, name) => `.theme-${name}.${variant.input.mode}` });
theme.cssVar('color.primary'); // 'var(--color-primary)'; always matches toCss
```

`toCss` writes only custom property declarations, plus `color-scheme` when the contract sets `colorScheme`, and doesn't touch the DOM. ID tokens have no CSS form, so they're skipped. Set `cssPrefix: 'app'` on the engine to get names like `--app-color-primary`.

### 6. The runtime: themes in the browser without the parser

Validate themes on the server, then send snapshots to the client:

```ts
// Server
const snapshot = themes.getTheme('ocean').toSnapshot(); // plain JSON
res.json(snapshot);

// Browser
import { ThemeRuntime } from '@diademwom/theme-engine/runtime';
const runtime = new ThemeRuntime({ contract, defaultTheme: 'ocean' });
const result = runtime.loadSnapshot('ocean', await (await fetch('/themes/ocean')).json());
runtime.getToken('ocean', 'color.primary', { mode: 'dark' });
runtime.getTheme('ocean').toCss();
```

A snapshot crosses the network, so `loadSnapshot` validates it again with the same safety pre-scan, contract checks and value checks. It's synchronous (about 0.1 ms) and has the same lookup API, fallback and protection as the engine.

### 7. Backdrops, icons and gradients

A theme can carry a gradient background, a backdrop image and an icon. Declare them in the contract:

```ts
export const contract = defineContract(
  {
    'color.text': token.color(),
    'color.surface': token.color(),
    'backdrop.gradient': token.gradient({ shape: 'backdrop.gradient-shape', angle: 'backdrop.gradient-angle' }),
    'backdrop.gradient-shape': token.id(['linear', 'radial']),
    'backdrop.gradient-angle': token.angle(), // degrees, 0 to 360
    'backdrop.image': token.image('backdrop'), // "backdrop", "backdrop-light", "backdrop-dark" or "none"
    'backdrop.layout': token.id(['tile', 'cover', 'contain']),
    'backdrop.tile-size': token.dimension(), // tile width; 0 = the image's own size
    'backdrop.focus': token.position(), // the part of the image kept in view, e.g. "70% 30%"
    'backdrop.narrow': token.image('backdrop-narrow'), // optional: a backdrop for phones, or "none"
    'brand.icon': token.image('icon'),
  },
  {
    contrastPairs: [
      { foreground: 'color.text', background: 'color.surface' },
      // Checked against every stop; translucent stops are composited over `under` first.
      { foreground: 'color.text', background: 'backdrop.gradient', under: 'color.surface' },
    ],
    backdrop: {
      image: 'backdrop.image',
      layout: 'backdrop.layout',
      tileSize: 'backdrop.tile-size',
      gradient: 'backdrop.gradient',
      focus: 'backdrop.focus',
      narrowImage: 'backdrop.narrow',
      narrowWidth: 640, // the default: screens up to 640 CSS pixels wide get the narrow backdrop
    },
  },
);

// Images are served by the app; the engine only names them. The URL must be a same-origin path.
export const themes = new ThemeEngine({ contract, imageUrl: (name) => `/api/icons/custom/${name}` });
```

- **Gradients** are DTCG 2025.10 `gradient` tokens: 2 to 16 `{ color, position }` stops, positions 0 to 1 in order. Stops can be aliases (`"{color.surface}"`), so each mode gets its own gradient. DTCG has no gradient shape or angle, so they are the sibling ID and angle tokens the contract links (`$type: "string"` and `$type: "number"` in the theme). Each can differ per mode.
- **Images** are `$type: "string"` tokens whose value is the slot (`"backdrop"` or `"icon"`), the slot for one mode (`"backdrop-light"`, `"backdrop-dark"`, `"icon-light"`, `"icon-dark"`) or `"none"`. The image itself comes from the theme bundle and is stored by the app as `theme-<theme name>-<slot>[-<mode>]`, e.g. `theme-ocean-backdrop` or `theme-ocean-backdrop-dark`. Use the plain slot for an image shared by every mode (or a single-mode theme), and the per-mode names where light and dark differ, for example `"backdrop"` in the base set and `"backdrop-dark"` in the `dark` context. The suffix is only part of the file name; it isn't tied to a modifier. A child theme that doesn't set an image inherits its base's (`theme-<base>-backdrop`). Only themes with lowercase names (letters, digits and `-`) can have images, so the names are always valid icon names.
- **Layout:** `tile` repeats the image (at `tileSize` wide, or its own size); `cover` fills the screen and crops; `contain` fits inside it. Like any token, it can differ between dark and light modes.
- **Focus:** with `focus`, `cover` crops around that point instead of the centre, so a subject off to one side stays on screen when a phone shows only a narrow strip of the picture (`contain` places the image there). Without it, the image is centred.
- **Narrow backdrops:** with `narrowImage`, a theme can supply a second picture for narrow screens (`"backdrop-narrow"`, or `"backdrop-narrow-light"`/`"-dark"` per mode), for art whose composition needs to change on a phone rather than just be cropped. `toCss` writes the backdrop properties again inside `@media (max-width: <narrowWidth>px)` with that image, keeping the layout, focus and gradient. A theme sets it to `"none"` to keep its backdrop on phones.
- **Self-adapting SVGs:** an SVG backdrop can also adapt itself: a `<style>` with a media query such as `@media (max-aspect-ratio: 4/5)` can switch between views of the same artwork (`<use href="#art">` inside nested `<svg>` elements with their own `viewBox`). Inside a CSS background, media queries see the image's own box. That passes the SVG checks (it's plain CSS with only internal references) and needs no narrow image.
- **Contrast** can't be judged against a picture. Prefer transparent SVGs, which sit over the theme's background colour in either mode; keep full wallpapers (PNG, JPEG, WebP) subtle.

`toCss` writes the tokens (`--backdrop-gradient: linear-gradient(135deg, …)`, `--brand-icon: url("/api/icons/custom/theme-ocean-icon")`) and, with the `backdrop` option, four layered properties to use together. The image is on top and the gradient is under it:

```css
body {
  background-color: var(--color-surface);
  background-image: var(--backdrop-layers);       /* url("…"), linear-gradient(…) */
  background-repeat: var(--backdrop-repeat);      /* repeat, no-repeat */
  background-size: var(--backdrop-size);          /* 96px, 100% 100% */
  background-position: var(--backdrop-position);  /* 0 0, 0 0 */
  background-attachment: fixed;
}
```

Without `imageUrl`, images are left out of the CSS (as ID tokens are). The engine checks every URL `imageUrl` returns and throws `ThemeConfigError` if it isn't a plain same-origin path (`/` then letters, digits and `_ . ~ / -`; no `//`, `.` or `..` segments).

## Theme bundles (backdrops and icons)

A theme bundle is a `.zip` holding `theme.json` and, optionally, backdrops (`backdrop.svg`, `.png`, `.jpg` or `.webp`), icons (`icon.svg`, `.png` or `.webp`) and narrow backdrops (`backdrop-narrow.svg`, `.png`, `.jpg` or `.webp`), each plain or per mode (`backdrop-light.png`, `backdrop-dark.webp`, `icon-dark.svg`, `backdrop-narrow-dark.png`, …), all at the top level. Each name has at most one file, so a bundle holds up to nine images. Every image in the bundle must be used by the theme. Nothing else is allowed: no folders, no other files (so not the `__MACOSX` folder macOS adds; create bundles with `zip -X` or a theme builder).

```ts
import { readThemeBundle } from '@diademwom/theme-engine/bundle';
import { themeImageNames } from '@diademwom/theme-engine';

// 1. For a downloaded bundle, verify its signature and sha256 first.
// 2. Unpack and check it in memory.
const bundle = readThemeBundle(zipBytes);
if (!bundle.ok) return showErrors(bundle.errors);

// 3. Validate and install the theme with its images.
const result = await themes.load('ocean', bundle.theme, { images: bundle.images, contrast: 'reject' });
if (result.ok) {
  for (const image of result.images) await icons.save(image.name, image.contentType, image.bytes); // theme-ocean-backdrop, …
  for (const name of result.staleImages) await icons.delete(name); // dropped images no loaded theme still uses
}

// Uninstalling: themes that extended this one keep inherited images, so delete only unused ones.
themes.unload('ocean');
const inUse = new Set(themes.imagesInUse());
for (const name of themeImageNames('ocean')) if (!inUse.has(name)) await icons.delete(name); // ignore names never stored

// After a restart, reload stored themes without their image files:
await themes.load('ocean', storedJson, { images: 'installed' });
```

The app stores and serves the images (for example as saved icons, through its icon cache), and deletes them when nothing uses them any more. `staleImages` and `imagesInUse()` account for themes that inherit a base theme's images. Visitors' browsers only ever load images from the app itself.

Every image the theme uses must be in the bundle (`missing-image`), and every image in the bundle must be used (`unused-image`). `load` only accepts images that came from `readThemeBundle`.

**How bundles are checked.** Archives are a classic attack surface, so `readThemeBundle` never extracts anything to disk and refuses anything unusual:

| Risk | What the reader does |
|---|---|
| Path traversal (`../`), absolute paths, symlinks, folders | Names must exactly match the allowlist above; symlinks and directories are refused. Nothing is written to disk. |
| Zip bombs | Size limits apply to the bytes actually inflated, not to the sizes the archive claims. Inflating stops as soon as an entry goes past its declared size or its limit. |
| Duplicates and disagreeing headers | Duplicate names (in any letter case) are refused. Each local header must match the central directory, entries must fill the archive in order with no hidden data before or between them, and every entry's size and CRC-32 must match. |
| Encryption, ZIP64, multi-part, unusual compression | Refused. Only stored and DEFLATE entries are read. |
| Image bombs | PNG, JPEG and WebP headers are read, and images over 8192 px on either side are refused. |
| Mislabelled files | The type is detected from the bytes and must match the extension. |
| Active SVG content | icon-resolver's `prepareSvg` removes known harmless export leftovers, then the strict check runs again. Scripts, event handlers, external references, `@import` and `foreignObject` are refused. |

Limits (change them with `readThemeBundle(bytes, { limits })`): the archive up to 10 MiB, `theme.json` up to 256 KiB, each image up to 1 MiB, and 8192 px per side. `theme.json` then goes through every check `load` applies to any theme.

## Theme format

A theme is one self-contained JSON document. It's either a plain DTCG token tree or a DTCG 2025.10 resolver document with variants:

```json
{
  "version": "2025.10",
  "sets": { "base": { "sources": [{ "color": { "$type": "color", "primary": { "$value": { "colorSpace": "srgb", "components": [0, 0.4, 0.8] } } } }] } },
  "modifiers": {
    "mode": { "default": "light", "contexts": { "light": [], "dark": [{ "color": { "primary": { "$value": { "colorSpace": "srgb", "components": [0.4, 0.7, 1] } } } }] } }
  },
  "resolutionOrder": [{ "$ref": "#/sets/base" }, { "$ref": "#/modifiers/mode" }]
}
```

| Kind | DTCG form |
|---|---|
| Color | `color` objects in `srgb`, `srgb-linear`, `display-p3`, `hsl`, `hwb`, `oklab` or `oklch` |
| Dimension | `{ "value": number, "unit": "px" \| "rem" \| "em" }` |
| Shadow | One shadow object or an array of up to 8 |
| Border | Color, width, and a keyword `style` |
| Typography (opt-in) | Font family names, size, weight, line height, letter spacing |
| ID (e.g. logo, color scheme, gradient shape, backdrop layout) | `$type: "string"`, with a value from the contract's list |
| Angle | `$type: "number"`, degrees from 0 to 360 |
| Gradient | `$type: "gradient"`: 2 to 16 `{ "color", "position" }` stops |
| Image | `$type: "string"`: the slot (`"backdrop"` or `"icon"`), optionally with `-light` or `-dark`, or `"none"`; the file comes from the theme bundle |

Aliases (`"{color.primary}"`) work across sets, modifiers and inherited themes.

**Not supported:** `sources` that point to other files, `$ref` inside token values, group `$extends`, and string colors such as `"#fff"`. Each produces a diagnostic.

## Safety and trust model

Themes are untrusted, including ones an administrator installs without reading. Every theme and every snapshot goes through these rules:

- **Visual only.** The contract is an allowlist; a theme can't add tokens, supply selectors, raw CSS, scripts, URLs or layout. Images come only from checked theme bundles, and the theme refers to them by slot name, never by URL.
- **No external references.** `$ref` may only point to `#/sets/…` or `#/modifiers/…`. The parser's loader refuses every file and network request.
- **Limits** on document size, nesting depth, node count, string length, token count, reference depth (8 hops), and variant count. Reference cycles and circular inheritance are rejected. All limits can be changed through `limits`.
- **No prototype tricks.** Keys and token values named after `Object.prototype` members (`__proto__`, `constructor`, `toString`, `valueOf`, …) are rejected. Input is copied onto null-prototype objects before anything else reads it.
- **CSS comes only from validated typed values** (numbers and keywords), never from strings the theme author wrote. Strings containing `; { } < > \ " ' ( )`, comments, `url(`, `@import`, URLs or paths are rejected. The only `url(…)` in the output is built by the app's `imageUrl` from an engine-made image name, and is checked to be a plain same-origin path.
- **Restricted names.** Theme, modifier and context names, and CSS prefixes, use only safe characters. Custom selectors from app code are checked for characters that could end the rule.
- **Inert diagnostics.** Text taken from the theme is escaped (`\u003c`) in messages and percent-encoded in pointers. Every diagnostic field is printable ASCII with no `<`, `>`, `&` or backtick.
- **No crashes from content.** Values are shape-checked before the parser sees them. If the parser fails anyway, the result is a diagnostic, not an exception.
- **Install-time controls:** `validate` previews a theme without storing it; `contrast: 'reject'` blocks unreadable themes; `protected` keeps built-ins in place.

The safety rules are covered by unit tests and by property-based fuzz tests (fast-check). The fuzz tests treat any parser crash as a failure, and check that every loaded theme's CSS matches a strict grammar.

## Development

```sh
npm run verify   # typecheck, lint, build, declaration check, tests (Node and Chromium), bundle size budgets
npm test         # both Vitest projects; or test:node / test:browser
```

Browser tests use Playwright's Chromium: run `npx playwright install chromium-headless-shell` once. `npm run size` fails if the runtime goes over 12.5 KiB gzip or the full engine over 75 KiB, or if the bundle reader leaks into either. Design notes, including the parser's limits, are in [docs/DESIGN.md](docs/DESIGN.md); changes are in [CHANGELOG.md](CHANGELOG.md).

## Licence

MIT. See [LICENSE](LICENSE).
