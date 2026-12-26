import { jsonLanguage } from "@codemirror/lang-json";
import { isNode, isScalar, parseDocument, stringify, visit, YAMLError } from "yaml";

export type DefinitionCodeFormat = "json" | "yaml";
export type DefinitionCodeState = { text: string; format: DefinitionCodeFormat; base: string };
export type DefinitionCodeError = {
  key: string;
  params: Record<string, string | number>;
  line: number;
  column: number;
  position: number;
};
export type DefinitionCodeResult =
  { value: Record<string, unknown>; error: null } | { value: null; error: DefinitionCodeError };

export class DefinitionCodeException extends Error {
  constructor(readonly issue: DefinitionCodeError) {
    super(issue.key);
  }
}

const MAX_TEXT = 2_000_000;
const MAX_DEPTH = 100;
const MAX_NODES = 100_000;

function issue(key: string, params: Record<string, string | number> = {}): DefinitionCodeError {
  return { key, params, line: 1, column: 1, position: 0 };
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function check(value: unknown): DefinitionCodeError | null {
  if (!object(value)) return issue("rootObject");
  let nodes = 0;
  let expandedLength = 0;
  const consume = (length: number) => {
    expandedLength += length;
    return expandedLength > MAX_TEXT ? issue("tooLong", { limit: MAX_TEXT }) : null;
  };
  const ancestors = new Set<object>();
  function visit(item: unknown, path: string, depth: number): DefinitionCodeError | null {
    if (++nodes > MAX_NODES) return issue("tooManyNodes", { limit: MAX_NODES });
    if (depth > MAX_DEPTH) return issue("tooDeep", { limit: MAX_DEPTH });
    if (item === null) return consume(4);
    if (typeof item === "string") return consume(JSON.stringify(item).length);
    if (typeof item === "boolean") return consume(item ? 4 : 5);
    if (typeof item === "number") {
      if (!Number.isFinite(item)) return issue("invalidValue", { path });
      return Number.isInteger(item) && !Number.isSafeInteger(item)
        ? issue("unsafeInteger", { path })
        : consume(String(item).length);
    }
    if (typeof item !== "object" || ancestors.has(item)) return issue("invalidValue", { path });
    const prototype = Object.getPrototypeOf(item);
    if (!Array.isArray(item) && prototype !== Object.prototype && prototype !== null)
      return issue("invalidValue", { path });
    const brackets = consume(2);
    if (brackets) return brackets;
    ancestors.add(item);
    const entries = Array.isArray(item) ? item.entries() : Object.entries(item);
    let first = true;
    for (const [key, child] of entries) {
      const separator = consume(
        (first ? 0 : 1) + (Array.isArray(item) ? 0 : JSON.stringify(key).length + 1),
      );
      if (separator) return separator;
      first = false;
      const error = visit(child, `${path}.${key}`, depth + 1);
      if (error) return error;
    }
    ancestors.delete(item);
    return null;
  }
  return visit(value, "$", 0);
}

function parseYaml(text: string): unknown {
  const document = parseDocument(text, {
    schema: "core",
    resolveKnownTags: false,
    prettyErrors: false,
  });
  const error = document.errors[0] ?? document.warnings[0];
  if (error) throw error;
  visit(document, {
    Pair(_key, pair) {
      if (!isScalar(pair.key) || typeof pair.key.value !== "string") {
        const position = isNode(pair.key) ? (pair.key.range?.[0] ?? 0) : 0;
        throw new YAMLError(
          "YAMLParseError",
          [position, position + 1],
          "NON_STRING_KEY",
          "YAML keys must be strings; quote the key",
        );
      }
    },
  });
  return document.toJS({ maxAliasCount: MAX_NODES });
}

export function parseDefinitionCode(
  text: string,
  format: DefinitionCodeFormat,
): DefinitionCodeResult {
  if (text.length > MAX_TEXT) return { value: null, error: issue("tooLong", { limit: MAX_TEXT }) };
  let value: unknown;
  try {
    value = format === "json" ? JSON.parse(text) : parseYaml(text);
  } catch (error) {
    if (error instanceof RangeError)
      return { value: null, error: issue("tooDeep", { limit: MAX_DEPTH }) };
    if (error instanceof Error && error.message.includes("Excessive alias count"))
      return { value: null, error: issue("tooManyNodes", { limit: MAX_NODES }) };
    let position = 0;
    if (error instanceof YAMLError) position = error.pos[0];
    else {
      let found = false;
      jsonLanguage.parser.parse(text).iterate({
        enter(node) {
          if (!found && node.type.isError) {
            position = node.from;
            found = true;
          }
        },
      });
    }
    position = Math.min(position, text.length);
    const before = text.slice(0, position);
    return {
      value: null,
      error: {
        key:
          error instanceof YAMLError && error.code === "NON_STRING_KEY"
            ? "stringKey"
            : "syntaxError",
        params: { message: error instanceof Error ? error.message : String(error) },
        position,
        line: before.split("\n").length,
        column: position - before.lastIndexOf("\n"),
      },
    };
  }
  const error = check(value);
  return error ? { value: null, error } : { value: value as Record<string, unknown>, error: null };
}

function formatDefinitionCode(base: string, format: DefinitionCodeFormat): string {
  const normalized = JSON.parse(base);
  const text =
    format === "json"
      ? JSON.stringify(normalized, null, 2)
      : stringify(normalized, { schema: "core", aliasDuplicateObjects: false, lineWidth: 0 });

  return text.length > MAX_TEXT ? base : text;
}

export function dumpDefinitionCode(value: object, format: DefinitionCodeFormat): string {
  return formatDefinitionCode(definitionCodeBase(value), format);
}


export function definitionCodeBase(value: object): string {
  const error = check(value);
  if (error) throw new DefinitionCodeException(error);
  return JSON.stringify(value, (_key, item) =>
    object(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([left], [right]) =>
            left < right ? -1 : left > right ? 1 : 0,
          ),
        )
      : item,
  );
}

export function createDefinitionCodeState(
  value: object,
  format: DefinitionCodeFormat = "json",
): DefinitionCodeState {
  const base = definitionCodeBase(value);
  return { text: formatDefinitionCode(base, format), format, base };
}

export function isDefinitionCodeDirty(state: DefinitionCodeState): boolean {
  return state.text !== formatDefinitionCode(state.base, state.format);
}

export function refreshDefinitionCodeState(
  state: DefinitionCodeState,
  value: object,
): DefinitionCodeState {
  const base = definitionCodeBase(value);
  return state.base === base || isDefinitionCodeDirty(state)
    ? state
    : { text: formatDefinitionCode(base, state.format), format: state.format, base };
}

export function acceptDefinitionCodeResult(
  state: DefinitionCodeState,
  submitted: DefinitionCodeState,
  value: object,
): DefinitionCodeState {
  if (state.base !== submitted.base) return state;
  const base = definitionCodeBase(value);
  if (state.text === submitted.text && state.format === submitted.format)
    return { text: formatDefinitionCode(base, state.format), format: state.format, base };
  return { ...state, base };
}
