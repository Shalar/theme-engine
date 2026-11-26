import type { DiagnosticBag } from '../diagnostics.js';
import type { ThemeModifier, ThemeVariant } from './Theme.js';

/** Every combination of modifier contexts, in document order; `undefined` if there are too many. */
export function enumerateVariants(
  modifiers: readonly ThemeModifier[],
  maxVariants: number,
  bag: DiagnosticBag,
): readonly ThemeVariant[] | undefined {
  const count = modifiers.reduce((product, modifier) => product * modifier.contexts.length, 1);
  if (count > maxVariants) {
    bag.error({ code: 'too-many-variants', message: `The theme has ${count} variants; the limit is ${maxVariants}.` });
    return undefined;
  }
  let combos: Record<string, string>[] = [{}];
  for (const modifier of modifiers) {
    combos = combos.flatMap((combo) => modifier.contexts.map((context) => ({ ...combo, [modifier.name]: context })));
  }
  return combos.map((input) => {
    const entries = modifiers.map((modifier) => [modifier.name, input[modifier.name] ?? modifier.defaultContext] as const);
    const isDefault = modifiers.every((modifier) => input[modifier.name] === modifier.defaultContext);
    return Object.freeze({
      id: entries.length === 0 ? 'default' : entries.map(([name, context]) => `${name}=${context}`).join(','),
      input: Object.freeze(Object.fromEntries(entries)),
      isDefault,
    });
  });
}
