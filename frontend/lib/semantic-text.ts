import { translate } from "@/i18n/runtime";
import { CORE_SCHEMA, YAMLException, dump, load } from "js-yaml";
import type { SemanticModelDraft } from "./contracts.gen";
import { cubes, isObject, objects, type NativeObject } from "./semantic-model";


export type NativeFormat = "json" | "yaml";
export type TextError = { message: string; line: number; column: number };
export type TextDiagnostic = {
  from: number;
  to: number;
  severity: "error" | "warning";
  message: string;
};



function parse(
  text: string,
): { value: NativeObject; error: null } | { value: null; error: TextError; position: number } {
  let value: unknown;
  try {
    value = load(text, { schema: CORE_SCHEMA });
  } catch (error) {
    if (!(error instanceof YAMLException)) throw error;
    return {
      value: null,
      error: {
        message: translate("host:m_7e1b8cf0f18c", { v0: error.reason || error.message }),
        line: (error.mark?.line ?? 0) + 1,
        column: (error.mark?.column ?? 0) + 1,
      },
      position: error.mark?.position ?? 0,
    };
  }
  if (!isObject(value))
    return {
      value: null,
      error: { message: translate("host:m_4b6415cbe651"), line: 1, column: 1 },
      position: 0,
    };
  return { value, error: null };
}

export function parseNativeText(
  text: string,
): { value: NativeObject; error: null } | { value: null; error: TextError } {
  const result = parse(text);
  return result.error ? { value: null, error: result.error } : result;
}


export function lintYamlText(text: string): TextDiagnostic[] {
  const result = parse(text);
  if (!result.error) return [];
  const at = Math.min(result.position, text.length);
  return [
    {
      from: at,
      to: Math.min(at + 1, text.length),
      severity: "error",
      message: result.error.message,
    },
  ];
}

export function dumpNative(native: unknown, format: NativeFormat): string {
  return format === "json"
    ? JSON.stringify(native, null, 2)
    : dump(native, { schema: CORE_SCHEMA, lineWidth: -1, noRefs: true });
}


function shapeErrors(native: NativeObject): { key: string; message: string }[] {
  return [
    ...Object.keys(native)
      .filter((key) => key !== "cubes" && key !== "views")
      .map((key) => ({ key, message: translate("host:m_64e27465691e", { v0: key }) })),
    ...["cubes", "views"]
      .filter((key) => !Array.isArray(native[key]))
      .map((key) => ({
        key,
        message:
          native[key] === undefined
            ? translate("host:m_bf669da88f4b", { v0: key })
            : translate("host:m_b39bee34e13e", { v0: key }),
      })),
  ];
}


function keyRange(text: string, key: string): { from: number; to: number } {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(^|[{,])([ \\t]*)(["']?${escaped}["']?)[ \\t]*:`, "m").exec(text);
  if (!match) return { from: 0, to: 0 };
  const from = match.index + match[1].length + match[2].length;
  return { from, to: from + match[3].length };
}

export function lintNativeText(text: string): TextDiagnostic[] {
  const diagnostics: TextDiagnostic[] = [];
  const result = parse(text);
  if (result.error) {
    const from = Math.min(result.position, text.length);
    diagnostics.push({
      from,
      to: Math.min(from + 1, text.length),
      severity: "error",
      message: result.error.message,
    });
  } else {
    for (const { key, message } of shapeErrors(result.value))
      diagnostics.push({ ...keyRange(text, key), severity: "error", message });
  }

  const trap = /^[ \t]*(?:-[ \t]+)?["']?(?:sql|join_path)["']?[ \t]*:[ \t]*(\{.*)$/gm;
  for (const match of text.matchAll(trap)) {
    const end = match.index + match[0].length;
    diagnostics.push({
      from: end - match[1].length,
      to: end,
      severity: "warning",
      message: translate("host:m_8d7dad52f23e"),
    });
  }
  return diagnostics.sort((a, b) => a.from - b.from);
}

export function vanishedCubes(draft: SemanticModelDraft, native: NativeObject): string[] {
  const kept = new Set(objects(native.cubes).map((cube) => String(cube.name)));
  return cubes(draft)
    .map((cube) => String(cube.name))
    .filter((name) => !kept.has(name));
}






export function applyNative(
  draft: SemanticModelDraft,
  native: NativeObject,
): { draft: SemanticModelDraft; error: null } | { draft: null; error: string } {
  const shape = shapeErrors(native);
  if (shape.length) return { draft: null, error: shape.map((item) => item.message).join("；") };
  const items = native.cubes as unknown[];
  if (!items.every((cube) => isObject(cube) && typeof cube.name === "string"))
    return { draft: null, error: translate("host:m_25dcccaf9832") };
  const names = new Set(objects(items).map((cube) => String(cube.name)));
  const unbound = [...names].filter((name) => !Object.hasOwn(draft.bindings ?? {}, name));
  if (unbound.length)
    return {
      draft: null,
      error: translate("host:m_8f7d36c34b9f", { v0: unbound.join("、") }),
    };
  const keep = <T>(record?: Record<string, T>) =>
    record && Object.fromEntries(Object.entries(record).filter(([name]) => names.has(name)));
  return {
    draft: { ...draft, native, bindings: keep(draft.bindings), layout: keep(draft.layout) },
    error: null,
  };
}
