import { defineContract, ThemeEngine, token, type ContractTokens, type EngineLogger } from '../../src/index.js';

export const contract = defineContract(
  {
    'color.primary': token.color(),
    'color.accent': token.color(),
    'color.text': token.color(),
    'color.surface': token.color(),
    'radius.card': token.dimension(),
    'radius.button': token.dimension(),
    'shadow.card': token.shadow(),
    'border.card': token.border(),
    'brand.logo': token.id(['wave', 'sun', 'leaf']),
  },
  { contrastPairs: [{ foreground: 'color.text', background: 'color.surface' }] },
);

export type AppTokens = ContractTokens<typeof contract>;

export class MemoryLogger implements EngineLogger {
  public readonly messages: string[] = [];

  public warn(message: string): void {
    this.messages.push(message);
  }
}

export function createEngine(
  options: { defaultTheme?: string; cssPrefix?: string; logger?: EngineLogger } = {},
): ThemeEngine<AppTokens> {
  return new ThemeEngine({ contract, logger: options.logger ?? new MemoryLogger(), ...options });
}
