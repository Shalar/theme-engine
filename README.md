# @diademwom/theme-engine

A security-first theme engine. It loads **untrusted, visual-only themes** written as [DTCG 2025.10](https://www.designtokens.org/) JSON, and turns them into typed token values and CSS custom properties. Themes are assumed to be hostile, including third-party themes that an administrator installs without reading.

- **Full engine** (`@diademwom/theme-engine`): parses and validates theme documents with [`@terrazzo/parser`](https://terrazzo.app/docs/reference/js-api/) 2.10.0. Use it on the server, or wherever themes are installed.
- **Runtime** (`@diademwom/theme-engine/runtime`, about 10 KiB gzip): loads snapshots that the full engine produced, without the parser, and serves the same lookups and CSS. Use it in the browser.

Neither has a framework dependency or uses Node-only APIs. Storing and uploading themes, remembering each user's theme, applying CSS to the page, and loading fonts, images or icons are the app's job.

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
| ID (e.g. logo, color scheme) | `$type: "string"`, with a value from the contract's list |

Aliases (`"{color.primary}"`) work across sets, modifiers and inherited themes.

**Not supported:** `sources` that point to other files, `$ref` inside token values, group `$extends`, and string colors such as `"#fff"`. Each produces a diagnostic.

## Safety and trust model

Themes are untrusted, including ones an administrator installs without reading. Every theme and every snapshot goes through these rules:

- **Visual only.** The contract is an allowlist; a theme can't add tokens, supply selectors, raw CSS, scripts, URLs or layout, or provide its own logo.
- **No external references.** `$ref` may only point to `#/sets/…` or `#/modifiers/…`. The parser's loader refuses every file and network request.
- **Limits** on document size, nesting depth, node count, string length, token count, reference depth (8 hops), and variant count. Reference cycles and circular inheritance are rejected. All limits can be changed through `limits`.
- **No prototype tricks.** Keys and token values named after `Object.prototype` members (`__proto__`, `constructor`, `toString`, `valueOf`, …) are rejected. Input is copied onto null-prototype objects before anything else reads it.
- **CSS comes only from validated typed values** (numbers and keywords), never from strings the theme author wrote. Strings containing `; { } < > \ " ' ( )`, comments, `url(`, `@import`, URLs or paths are rejected.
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

Browser tests use Playwright's Chromium: run `npx playwright install chromium-headless-shell` once. `npm run size` fails if the runtime goes over 11 KiB gzip or the full engine over 75 KiB. Design notes, including the parser's limits, are in [docs/DESIGN.md](docs/DESIGN.md); changes are in [CHANGELOG.md](CHANGELOG.md).

## Licence

MIT. See [LICENSE](LICENSE).
