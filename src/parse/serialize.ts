import type { JsonValue } from '../json.js';

export interface SerializableToken {
  readonly path: string;
  readonly type: string;
  readonly value: JsonValue;
}

export interface TokenRange {
  readonly path: string;
  readonly start: number;
  readonly end: number;
}

interface GroupNode {
  readonly groups: Map<string, GroupNode>;
  readonly tokens: Map<string, SerializableToken>;
}

/**
 * Writes tokens as a DTCG document with an explicit `$type` on every token, recording where each token's
 * text starts and ends so parser errors (which carry offsets) can be mapped back to token paths.
 */
export function serializeTokens(tokens: Iterable<SerializableToken>): { readonly src: string; readonly ranges: readonly TokenRange[] } {
  const root: GroupNode = { groups: new Map(), tokens: new Map() };
  for (const token of tokens) {
    const segments = token.path.split('.');
    const name = segments.pop() ?? '';
    let group = root;
    for (const segment of segments) {
      let next = group.groups.get(segment);
      if (next === undefined) {
        next = { groups: new Map(), tokens: new Map() };
        group.groups.set(segment, next);
      }
      group = next;
    }
    group.tokens.set(name, token);
  }
  const ranges: TokenRange[] = [];
  let src = '';
  const writeGroup = (group: GroupNode, indent: string): void => {
    const inner = `${indent}  `;
    const names = [...new Set([...group.groups.keys(), ...group.tokens.keys()])].sort();
    src += '{\n';
    names.forEach((name, index) => {
      src += `${inner}${JSON.stringify(name)}: `;
      const token = group.tokens.get(name);
      const child = group.groups.get(name);
      if (token !== undefined) {
        const start = src.length;
        src += `{ "$type": ${JSON.stringify(token.type)}, "$value": ${JSON.stringify(token.value)} }`;
        ranges.push({ path: token.path, start, end: src.length });
      } else if (child !== undefined) {
        writeGroup(child, inner);
      }
      src += index < names.length - 1 ? ',\n' : '\n';
    });
    src += `${indent}}`;
  };
  writeGroup(root, '');
  return { src, ranges };
}

export function pathAtOffset(ranges: readonly TokenRange[], offset: number): string | undefined {
  return ranges.find((range) => offset >= range.start && offset < range.end)?.path;
}
