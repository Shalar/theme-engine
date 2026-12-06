import type { ResolvedBackdrop } from '../contract/ThemeContract.js';
import type { TokenSpec, TokenValue } from '../contract/tokenTypes.js';
import { ThemeConfigError } from '../errors/errors.js';
import { AngleValue } from '../values/AngleValue.js';
import { DimensionValue } from '../values/DimensionValue.js';
import { GradientValue } from '../values/GradientValue.js';
import { ImageValue } from '../values/ImageValue.js';
import { PositionValue } from '../values/PositionValue.js';
import { TypographyValue } from '../values/TypographyValue.js';

/** Builds the URL an app serves a theme image from, e.g. `name => \`/api/icons/custom/${name}\``. */
export type ImageUrlBuilder = (name: string) => string;

/** What `declarationsFor` needs besides the values. */
export interface CssContext {
  readonly prefix: string | undefined;
  readonly specOf: (path: string) => TokenSpec | undefined;
  readonly imageUrl: ImageUrlBuilder | undefined;
  readonly backdrop: ResolvedBackdrop | undefined;
}

/**
 * Same-origin absolute paths only: no scheme, no `//` host, no `..` segment, and only characters that
 * are inert inside `url("…")`.
 */
const SAFE_IMAGE_URL = /^\/(?!\/)[A-Za-z0-9_.~\/-]{0,1023}$/;

export const CSS_PREFIX_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
/** App-supplied selectors may not contain anything that could end the rule or open another. */
const UNSAFE_SELECTOR = /[{};<>\\@\u0000-\u001f\u007f]|\/\*|\*\//;

export function cssVariableName(path: string, prefix: string | undefined): string {
  const name = path.replaceAll('.', '-');
  return prefix === undefined ? `--${name}` : `--${prefix}-${name}`;
}

export function assertPrefix(prefix: string | undefined): void {
  if (prefix !== undefined && !CSS_PREFIX_PATTERN.test(prefix)) {
    throw new ThemeConfigError(`cssPrefix ${JSON.stringify(prefix)} must be lowercase letters, digits and "-", starting with a letter.`);
  }
}

export function assertSelector(selector: string): void {
  if (selector.trim().length === 0 || selector.length > 512 || UNSAFE_SELECTOR.test(selector)) {
    throw new ThemeConfigError(`The selector ${JSON.stringify(selector)} is empty, too long, or contains characters that are not allowed.`);
  }
}

/** Checks the URL an app builds for an image; the result is safe inside `url("…")`. */
export function imageCssUrl(imageUrl: ImageUrlBuilder, name: string): string {
  // Apps may call this from plain JavaScript, so the result is checked as unknown.
  const url: unknown = imageUrl(name);
  if (typeof url !== 'string' || !SAFE_IMAGE_URL.test(url) || url.split('/').some((segment) => segment === '..' || segment === '.')) {
    throw new ThemeConfigError(
      `imageUrl returned ${JSON.stringify(String(url)).slice(0, 80)}; it must be a same-origin path such as "/icons/${name}", using letters, digits and "_ . ~ / -".`,
    );
  }
  return `url("${url}")`;
}

/** CSS for one token, or `undefined` when it has none (IDs, and images without `imageUrl`). */
function cssValueOf(value: TokenValue, values: ReadonlyMap<string, TokenValue>, context: CssContext, path: string): string | undefined {
  if (typeof value === 'string') {
    // An ID is written only when its token asks (`css: true`); IDs are letters, digits, "_" and "-", inert in CSS.
    const spec = context.specOf(path);
    return spec?.kind === 'id' && spec.css === true ? value : undefined;
  }
  if (value instanceof ImageValue) {
    if (context.imageUrl === undefined) {
      return undefined;
    }
    return value.name === null ? 'none' : imageCssUrl(context.imageUrl, value.name);
  }
  if (value instanceof GradientValue) {
    const spec = context.specOf(path);
    const shape = spec?.kind === 'gradient' ? values.get(spec.shape) : undefined;
    const angle = spec?.kind === 'gradient' ? values.get(spec.angle) : undefined;
    return value.toCss(shape === 'radial' ? 'radial' : 'linear', angle instanceof AngleValue ? angle : undefined);
  }
  return value.toCss();
}

/**
 * `name: value` pairs for one variant, sorted by token path, then the backdrop's derived properties.
 * ID tokens have no CSS form and are skipped, as are images when no `imageUrl` is configured.
 */
export function declarationsFor(values: ReadonlyMap<string, TokenValue>, context: CssContext): readonly (readonly [string, string])[] {
  const declarations: (readonly [string, string])[] = [];
  const paths = [...values.keys()].sort();
  for (const path of paths) {
    const value = values.get(path);
    const css = value === undefined ? undefined : cssValueOf(value, values, context, path);
    if (value === undefined || css === undefined) {
      continue;
    }
    const name = cssVariableName(path, context.prefix);
    declarations.push([name, css]);
    if (value instanceof TypographyValue) {
      declarations.push([`${name}-letter-spacing`, value.toCssLetterSpacing()]);
    }
  }
  return context.backdrop === undefined ? declarations : [...declarations, ...backdropDeclarations(values, context, context.backdrop)];
}

interface BackdropLayer {
  readonly image: string;
  readonly repeat: string;
  readonly size: string;
  readonly position: string;
}

/**
 * `--backdrop-layers` (image on top of gradient) and matching per-layer repeat, size and position lists. `imagePath`
 * is the image token drawn: the backdrop, or (for narrow screens) the narrow backdrop.
 */
function backdropDeclarations(
  values: ReadonlyMap<string, TokenValue>,
  context: CssContext,
  backdrop: ResolvedBackdrop,
  imagePath: string | undefined = backdrop.image,
): readonly (readonly [string, string])[] {
  const layers: BackdropLayer[] = [];
  const image = imagePath === undefined ? undefined : values.get(imagePath);
  if (image instanceof ImageValue && image.name !== null && context.imageUrl !== undefined) {
    const layout = backdrop.layout === undefined ? undefined : values.get(backdrop.layout);
    const tile = backdrop.tileSize === undefined ? undefined : values.get(backdrop.tileSize);
    const focus = backdrop.focus === undefined ? undefined : values.get(backdrop.focus);
    const url = imageCssUrl(context.imageUrl, image.name);
    if (layout === 'cover' || layout === 'contain') {
      layers.push({ image: url, repeat: 'no-repeat', size: layout, position: focus instanceof PositionValue ? focus.toCss() : 'center' });
    } else {
      const size = tile instanceof DimensionValue && tile.value > 0 ? tile.toCss() : 'auto';
      layers.push({ image: url, repeat: 'repeat', size, position: '0 0' });
    }
  }
  const gradient = backdrop.gradient === undefined ? undefined : values.get(backdrop.gradient);
  if (gradient instanceof GradientValue && backdrop.gradient !== undefined) {
    const css = cssValueOf(gradient, values, context, backdrop.gradient);
    if (css !== undefined) {
      layers.push({ image: css, repeat: 'no-repeat', size: '100% 100%', position: '0 0' });
    }
  }
  const list = (pick: (layer: BackdropLayer) => string, none: string): string => (layers.length === 0 ? none : layers.map(pick).join(', '));
  const name = (property: string): string => (context.prefix === undefined ? `--${property}` : `--${context.prefix}-${property}`);
  return [
    [name('backdrop-layers'), list((layer) => layer.image, 'none')],
    [name('backdrop-repeat'), list((layer) => layer.repeat, 'repeat')],
    [name('backdrop-size'), list((layer) => layer.size, 'auto')],
    [name('backdrop-position'), list((layer) => layer.position, '0 0')],
  ];
}

/**
 * The backdrop declarations for narrow screens, when the variant has a narrow backdrop: the same properties with
 * the narrow image in place of the backdrop. `undefined` when there's none (or no `imageUrl`).
 */
export function narrowBackdropDeclarations(values: ReadonlyMap<string, TokenValue>, context: CssContext): readonly (readonly [string, string])[] | undefined {
  const backdrop = context.backdrop;
  const narrow = backdrop?.narrowImage === undefined ? undefined : values.get(backdrop.narrowImage);
  if (backdrop === undefined || !(narrow instanceof ImageValue) || narrow.name === null || context.imageUrl === undefined) {
    return undefined;
  }
  return backdropDeclarations(values, context, backdrop, backdrop.narrowImage);
}

export function writeRule(selector: string, declarations: readonly (readonly [string, string])[]): string {
  const body = declarations.map(([name, value]) => `  ${name}: ${value};`).join('\n');
  return `${selector} {\n${body}\n}\n`;
}
