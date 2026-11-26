import { quote, type DiagnosticBag } from '../diagnostics.js';
import { isJsonArray, isJsonObject, type JsonValue } from '../json.js';
import { ALIAS_PATTERN } from '../safety/Prescan.js';
import type { CollectedToken } from './TokenCollector.js';

/** Every alias (`{path}`) inside a token value, including nested ones such as a shadow's color. */
export function referencesIn(value: JsonValue): readonly string[] {
  const found: string[] = [];
  const stack: JsonValue[] = [value];
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    if (typeof item === 'string') {
      const match = ALIAS_PATTERN.exec(item);
      if (match?.[1] !== undefined) {
        found.push(match[1]);
      }
    } else if (isJsonArray(item)) {
      stack.push(...item);
    } else if (isJsonObject(item)) {
      stack.push(...Object.values(item));
    }
  }
  return found;
}

/** Whole-value alias target, e.g. `color.primary` for `"{color.primary}"`. */
export function aliasTarget(value: JsonValue): string | undefined {
  return typeof value === 'string' ? ALIAS_PATTERN.exec(value)?.[1] : undefined;
}

/**
 * Checks the alias graph before the parser sees it: every target exists, there are no cycles, and no
 * chain is longer than `maxDepth` hops. Runs in linear time without recursion.
 */
export function checkReferences(
  tokens: ReadonlyMap<string, CollectedToken>,
  maxDepth: number,
  bag: DiagnosticBag,
  variant: string | undefined,
): boolean {
  const edges = new Map<string, readonly string[]>();
  let ok = true;
  for (const token of tokens.values()) {
    const targets = referencesIn(token.value);
    for (const target of targets) {
      if (!tokens.has(target)) {
        ok = false;
        bag.error({
          code: 'missing-reference',
          message: `Token ${quote(token.path)} references ${quote(`{${target}}`)}, which does not exist.`,
          tokenPath: token.path,
          pointer: token.pointer,
          variant,
        });
      }
    }
    edges.set(token.path, targets.filter((target) => tokens.has(target)));
  }
  if (!ok) {
    return false;
  }

  const depth = new Map<string, number>();
  const onStack = new Set<string>();
  for (const start of edges.keys()) {
    if (depth.has(start)) {
      continue;
    }
    const stack: { node: string; next: number }[] = [{ node: start, next: 0 }];
    onStack.add(start);
    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      if (frame === undefined) {
        break;
      }
      const targets = edges.get(frame.node) ?? [];
      const target = targets[frame.next];
      if (target !== undefined) {
        frame.next += 1;
        if (onStack.has(target)) {
          const cycle = [...stack.slice(stack.findIndex((entry) => entry.node === target)).map((entry) => entry.node), target];
          const origin = tokens.get(frame.node);
          bag.error({
            code: 'reference-cycle',
            message: `Reference cycle: ${cycle.map((node) => `{${node}}`).join(' references ')}.`,
            tokenPath: frame.node,
            pointer: origin?.pointer,
            variant,
          });
          return false;
        }
        if (!depth.has(target)) {
          onStack.add(target);
          stack.push({ node: target, next: 0 });
        }
        continue;
      }
      const own = Math.max(-1, ...targets.map((child) => depth.get(child) ?? 0)) + 1;
      depth.set(frame.node, own);
      if (own > maxDepth) {
        bag.error({
          code: 'reference-too-deep',
          message: `Token ${quote(frame.node)} resolves through ${own} references; the limit is ${maxDepth}.`,
          tokenPath: frame.node,
          pointer: tokens.get(frame.node)?.pointer,
          variant,
        });
        return false;
      }
      onStack.delete(frame.node);
      stack.pop();
    }
  }
  return ok;
}
