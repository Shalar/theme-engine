import type { ThemeContract } from '../contract/ThemeContract.js';
import type { TokenContract, TokenSpec, TokenValue } from '../contract/tokenTypes.js';
import { Theme, THEME_TOKEN } from '../engine/Theme.js';
import { BorderValue } from '../values/BorderValue.js';
import { ColorValue } from '../values/ColorValue.js';
import { DimensionValue } from '../values/DimensionValue.js';
import { ShadowValue } from '../values/ShadowValue.js';
import { TypographyValue } from '../values/TypographyValue.js';

/** Not a valid theme name, so it can't be selected, replaced or extended through the public API. */
export const FALLBACK_THEME_NAME = '(fallback)';

const NEUTRAL_FOREGROUND = new ColorValue('srgb', [0.1, 0.1, 0.1]);
const NEUTRAL_BACKGROUND = new ColorValue('srgb', [1, 1, 1]);
const NEUTRAL = new ColorValue('srgb', [0.5, 0.5, 0.5]);
const ZERO = new DimensionValue(0, 'px');

function neutralValue(path: string, spec: TokenSpec, roles: ReadonlyMap<string, 'foreground' | 'background'>): TokenValue {
  switch (spec.kind) {
    case 'color': {
      const role = roles.get(path);
      return role === 'foreground' ? NEUTRAL_FOREGROUND : role === 'background' ? NEUTRAL_BACKGROUND : NEUTRAL;
    }
    case 'dimension':
      return ZERO;
    case 'shadow':
      return new ShadowValue([]);
    case 'border':
      return new BorderValue(NEUTRAL, ZERO, 'solid');
    case 'typography':
      return new TypographyValue(['system-ui', 'sans-serif'], new DimensionValue(1, 'rem'), 400, 1.5, ZERO);
    case 'id': {
      const [first] = spec.ids;
      if (first === undefined) {
        throw new Error(`ID token ${path} declares no IDs.`);
      }
      return first;
    }
  }
}

/** Plain neutral values generated from the contract: a safety net when no default theme is loaded. */
export function createFallbackTheme<TTokens extends TokenContract>(
  contract: ThemeContract<TTokens>,
  cssPrefix: string | undefined,
): Theme<TTokens> {
  const roles = new Map<string, 'foreground' | 'background'>();
  for (const pair of contract.contrastPairs) {
    if (!roles.has(pair.foreground)) {
      roles.set(pair.foreground, 'foreground');
    }
    if (!roles.has(pair.background)) {
      roles.set(pair.background, 'background');
    }
  }
  const values = new Map<string, TokenValue>();
  for (const path of contract.paths) {
    const spec = contract.specOf(path);
    if (spec !== undefined) {
      values.set(path, neutralValue(path, spec, roles));
    }
  }
  return new Theme<TTokens>(THEME_TOKEN, {
    name: FALLBACK_THEME_NAME,
    contract,
    document: undefined,
    modifiers: [],
    variants: [Object.freeze({ id: 'default', input: Object.freeze({}), isDefault: true })],
    values: new Map([['default', values]]),
    cssPrefix,
    isFallback: true,
  });
}
