import { defineContract, ThemeEngine, token, type ContractTokens, type ImageUrlBuilder } from '../../src/index.js';
import { MemoryLogger } from './contract.js';

export const backdropContract = defineContract(
  {
    'color.text': token.color(),
    'color.surface': token.color(),
    'color.accent': token.color(),
    'backdrop.gradient': token.gradient({ shape: 'backdrop.gradient-shape', angle: 'backdrop.gradient-angle' }),
    'backdrop.gradient-shape': token.id(['linear', 'radial']),
    'backdrop.gradient-angle': token.angle(),
    'backdrop.image': token.image('backdrop'),
    'backdrop.layout': token.id(['tile', 'cover', 'contain']),
    'backdrop.tile-size': token.dimension(),
    'brand.icon': token.image('icon'),
  },
  {
    contrastPairs: [
      { foreground: 'color.text', background: 'color.surface' },
      { foreground: 'color.text', background: 'backdrop.gradient', under: 'color.surface' },
    ],
    backdrop: { image: 'backdrop.image', layout: 'backdrop.layout', tileSize: 'backdrop.tile-size', gradient: 'backdrop.gradient' },
  },
);

export type BackdropTokens = ContractTokens<typeof backdropContract>;

export const iconUrl: ImageUrlBuilder = (name) => `/api/icons/custom/${name}`;

export function createBackdropEngine(options: { imageUrl?: ImageUrlBuilder; contrast?: 'warn' | 'reject' } = {}): ThemeEngine<BackdropTokens> {
  return new ThemeEngine({ contract: backdropContract, logger: new MemoryLogger(), imageUrl: iconUrl, ...options });
}
