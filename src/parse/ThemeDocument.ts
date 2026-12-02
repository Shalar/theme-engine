import { pointerOf, quote, type DiagnosticBag } from '../diagnostics.js';
import { isJsonArray, isJsonObject, own, type JsonObject, type JsonValue } from '../json.js';
import { INTERNAL_REF_PATTERN } from '../safety/Prescan.js';
import type { ThemeModifier } from '../engine/Theme.js';
import { CONTEXT_NAME_PATTERN, MODIFIER_NAME_PATTERN } from './patterns.js';

const RESERVED_MODIFIERS: ReadonlySet<string> = new Set(['theme']);
const RESOLVER_KEYS: ReadonlySet<string> = new Set(['$schema', 'version', 'name', 'description', 'sets', 'modifiers', 'resolutionOrder']);

/** One token tree from the submitted document, with where it came from. */
export interface TokenSource {
  readonly tree: JsonObject;
  readonly file: string;
  /** Name of the theme whose document this tree belongs to (a base theme, for inherited layers). */
  readonly owner: string;
  readonly pointer: readonly (string | number)[];
}

export interface SetLayer {
  readonly kind: 'set';
  readonly name: string;
  readonly sources: readonly TokenSource[];
}

export interface ModifierLayer {
  readonly kind: 'modifier';
  readonly name: string;
  readonly defaultContext: string;
  readonly contexts: ReadonlyMap<string, readonly TokenSource[]>;
}

export type ThemeLayer = SetLayer | ModifierLayer;



/**
 * A theme's layers in resolution order. A plain token document is one set layer; a resolver
 * document lists sets and modifiers. Inheritance appends a child's layers after its base's.
 */
export class ThemeDocument {
  public readonly layers: readonly ThemeLayer[];

  private constructor(layers: readonly ThemeLayer[]) {
    this.layers = Object.freeze([...layers]);
    Object.freeze(this);
  }

  public static read(root: JsonValue, file: string, bag: DiagnosticBag, owner: string): ThemeDocument | undefined {
    if (!isJsonObject(root)) {
      bag.error({ code: 'invalid-structure', message: 'A theme must be a JSON object.', pointer: '' });
      return undefined;
    }
    if (own(root, 'resolutionOrder') === undefined) {
      return new ThemeDocument([{ kind: 'set', name: 'tokens', sources: [{ tree: root, file, owner, pointer: [] }] }]);
    }
    return new ResolverReader(root, file, bag, owner).read();
  }

  /** @internal */
  public static fromLayers(layers: readonly ThemeLayer[]): ThemeDocument {
    return new ThemeDocument(layers);
  }

  public extend(child: ThemeDocument): ThemeDocument {
    return new ThemeDocument([...this.layers, ...child.layers]);
  }

  /** Modifiers across all layers. A later layer's default wins; contexts are merged in first-seen order. */
  public modifiers(): readonly ThemeModifier[] {
    const byName = new Map<string, { contexts: string[]; defaultContext: string }>();
    for (const layer of this.layers) {
      if (layer.kind !== 'modifier') {
        continue;
      }
      const entry = byName.get(layer.name) ?? { contexts: [], defaultContext: layer.defaultContext };
      for (const context of layer.contexts.keys()) {
        if (!entry.contexts.includes(context)) {
          entry.contexts.push(context);
        }
      }
      entry.defaultContext = layer.defaultContext;
      byName.set(layer.name, entry);
    }
    return [...byName].map(([name, entry]) =>
      Object.freeze({ name, contexts: Object.freeze([...entry.contexts]), defaultContext: entry.defaultContext }),
    );
  }

  /** Token sources that apply for one modifier input, in override order. */
  public sourcesFor(input: Readonly<Record<string, string>>): readonly TokenSource[] {
    const sources: TokenSource[] = [];
    for (const layer of this.layers) {
      if (layer.kind === 'set') {
        sources.push(...layer.sources);
      } else {
        sources.push(...(layer.contexts.get(input[layer.name] ?? layer.defaultContext) ?? []));
      }
    }
    return sources;
  }
}

class ResolverReader {
  private readonly root: JsonObject;
  private readonly file: string;
  private readonly bag: DiagnosticBag;
  private readonly owner: string;

  public constructor(root: JsonObject, file: string, bag: DiagnosticBag, owner: string) {
    this.root = root;
    this.file = file;
    this.bag = bag;
    this.owner = owner;
  }

  public read(): ThemeDocument | undefined {
    const errorsBefore = this.bag.errors.length;
    for (const key of Object.keys(this.root)) {
      if (!RESOLVER_KEYS.has(key)) {
        this.fail('unsupported-property', `Resolver documents do not support ${quote(key)}.`, [key]);
      }
    }
    if (own(this.root, 'version') !== '2025.10') {
      this.fail('invalid-structure', 'Resolver documents must declare "version": "2025.10".', ['version']);
    }
    const sets = this.optionalObject('sets');
    const modifiers = this.optionalObject('modifiers');
    const order = own(this.root, 'resolutionOrder');
    if (!isJsonArray(order) || order.length === 0) {
      this.fail('invalid-structure', '"resolutionOrder" must be a non-empty array.', ['resolutionOrder']);
      return undefined;
    }
    const layers: ThemeLayer[] = [];
    const used = new Set<string>();
    order.forEach((entry, index) => {
      const path = ['resolutionOrder', index];
      const layer = this.readOrderEntry(entry, path, sets, modifiers);
      if (layer === undefined) {
        return;
      }
      const key = `${layer.kind}:${layer.name}`;
      if (used.has(key)) {
        this.fail('invalid-structure', `The ${layer.kind} ${quote(layer.name)} appears more than once in "resolutionOrder".`, path);
        return;
      }
      used.add(key);
      layers.push(layer);
    });
    return this.bag.errors.length > errorsBefore ? undefined : ThemeDocument.fromLayers(layers);
  }

  private readOrderEntry(
    entry: JsonValue,
    path: readonly (string | number)[],
    sets: JsonObject | undefined,
    modifiers: JsonObject | undefined,
  ): ThemeLayer | undefined {
    if (!isJsonObject(entry)) {
      this.fail('invalid-structure', 'Each "resolutionOrder" entry must be an object.', path);
      return undefined;
    }
    const ref = own(entry, '$ref');
    if (typeof ref === 'string') {
      if (Object.keys(entry).length !== 1) {
        this.fail('unsupported-property', 'A "$ref" entry cannot have other properties.', path);
        return undefined;
      }
      const match = INTERNAL_REF_PATTERN.exec(ref);
      const collection = match?.[1] === 'sets' ? sets : modifiers;
      const name = match?.[2] ?? '';
      const target = collection === undefined ? undefined : own(collection, name);
      const targetPath = [match?.[1] ?? 'sets', name];
      if (target === undefined) {
        this.fail('missing-reference', `"resolutionOrder" points to ${quote(ref)}, which is not defined.`, path);
        return undefined;
      }
      return match?.[1] === 'sets' ? this.readSet(name, target, targetPath) : this.readModifier(name, target, targetPath);
    }
    const type = own(entry, 'type');
    const name = own(entry, 'name');
    if (typeof name !== 'string' || (type !== 'set' && type !== 'modifier')) {
      this.fail('invalid-structure', 'Inline entries need "type" ("set" or "modifier") and "name".', path);
      return undefined;
    }
    return type === 'set' ? this.readSet(name, entry, path, ['type', 'name']) : this.readModifier(name, entry, path, ['type', 'name']);
  }

  private readSet(name: string, value: JsonValue, path: readonly (string | number)[], extraKeys: readonly string[] = []): SetLayer | undefined {
    if (!isJsonObject(value)) {
      this.fail('invalid-structure', `Set ${quote(name)} must be an object.`, path);
      return undefined;
    }
    this.onlyKeys(value, ['sources', 'description', '$extensions', ...extraKeys], path);
    const sources = this.readSources(own(value, 'sources'), [...path, 'sources']);
    return sources === undefined ? undefined : { kind: 'set', name, sources };
  }

  private readModifier(
    name: string,
    value: JsonValue,
    path: readonly (string | number)[],
    extraKeys: readonly string[] = [],
  ): ModifierLayer | undefined {
    if (!MODIFIER_NAME_PATTERN.test(name) || RESERVED_MODIFIERS.has(name)) {
      this.fail('invalid-name', `Modifier name ${quote(name)} must be lowercase letters, digits and "-", and not "theme".`, path);
      return undefined;
    }
    if (!isJsonObject(value)) {
      this.fail('invalid-structure', `Modifier ${quote(name)} must be an object.`, path);
      return undefined;
    }
    this.onlyKeys(value, ['contexts', 'default', 'description', '$extensions', ...extraKeys], path);
    const rawContexts = own(value, 'contexts');
    if (!isJsonObject(rawContexts) || Object.keys(rawContexts).length === 0) {
      this.fail('invalid-structure', `Modifier ${quote(name)} needs a non-empty "contexts" object.`, [...path, 'contexts']);
      return undefined;
    }
    const contexts = new Map<string, readonly TokenSource[]>();
    for (const [context, list] of Object.entries(rawContexts)) {
      const contextPath = [...path, 'contexts', context];
      if (!CONTEXT_NAME_PATTERN.test(context)) {
        this.fail('invalid-name', `Context name ${quote(context)} must be lowercase letters, digits and "-".`, contextPath);
        continue;
      }
      const sources = this.readSources(list, contextPath);
      if (sources !== undefined) {
        contexts.set(context, sources);
      }
    }
    const fallback = contexts.keys().next().value ?? '';
    const declared = own(value, 'default');
    if (declared !== undefined && (typeof declared !== 'string' || !contexts.has(declared))) {
      this.fail('invalid-structure', `The default for modifier ${quote(name)} must name one of its contexts.`, [...path, 'default']);
      return undefined;
    }
    return { kind: 'modifier', name, defaultContext: typeof declared === 'string' ? declared : fallback, contexts };
  }

  private readSources(value: JsonValue | undefined, path: readonly (string | number)[]): readonly TokenSource[] | undefined {
    if (!isJsonArray(value)) {
      this.fail('invalid-structure', 'Sources must be an array of inline token objects.', path);
      return undefined;
    }
    const sources: TokenSource[] = [];
    value.forEach((tree, index) => {
      if (!isJsonObject(tree) || own(tree, '$ref') !== undefined) {
        this.fail('invalid-structure', 'Each source must be an inline token object; file references are not supported.', [...path, index]);
        return;
      }
      sources.push({ tree, file: this.file, owner: this.owner, pointer: [...path, index] });
    });
    return sources;
  }

  private optionalObject(key: string): JsonObject | undefined {
    const value = own(this.root, key);
    if (value === undefined) {
      return undefined;
    }
    if (!isJsonObject(value)) {
      this.fail('invalid-structure', `${quote(key)} must be an object.`, [key]);
      return undefined;
    }
    return value;
  }

  private onlyKeys(value: JsonObject, allowed: readonly string[], path: readonly (string | number)[]): void {
    for (const key of Object.keys(value)) {
      if (!allowed.includes(key)) {
        this.fail('unsupported-property', `${quote(key)} is not supported here.`, [...path, key]);
      }
    }
  }

  private fail(
    code: 'invalid-structure' | 'unsupported-property' | 'missing-reference' | 'invalid-name',
    message: string,
    path: readonly (string | number)[],
  ): void {
    this.bag.error({ code, message, pointer: pointerOf(path) });
  }
}

