import type { CompletionContext, CompletionResult } from "@codemirror/autocomplete";

import {
  MEMBER_FORMATS,
  MEMBER_TYPES,
  memberParameters,
  type HelpLanguage,
  type SqlSnippet,
} from "./semantic-measure-help";
import type { NativeObject } from "./semantic-model";
import type { MemberKind, SqlReference } from "./semantic-members";
import { referenceCompletionSource } from "./sql/references";
import { dumpNative, parseNativeText, type TextError } from "./semantic-text";








const FORM_KEYS = new Set([
  "name",
  "title",
  "description",
  "type",
  "sql",
  "format",
  "public",
  "primary_key",
]);


const FORM_META_KEYS = new Set(["decimals", "unit", "synonyms"]);

const formMeta = (meta: unknown) =>
  !!meta &&
  typeof meta === "object" &&
  !Array.isArray(meta) &&
  Object.keys(meta).every((key) => FORM_META_KEYS.has(key));


export function advancedKeys(member: NativeObject): string[] {
  return Object.keys(member).filter(
    (key) => !FORM_KEYS.has(key) && !(key === "meta" && formMeta(member.meta)),
  );
}


export function fitsForm(patch: NativeObject): boolean {
  return Object.keys(patch).every((key) => FORM_KEYS.has(key));
}

export function hasAdvanced(member: NativeObject): boolean {
  return advancedKeys(member).length > 0;
}

export function dumpMember(member: NativeObject): string {
  return dumpNative(member, "yaml");
}

export function parseMember(
  text: string,
): { value: NativeObject; error: null } | { value: null; error: TextError } {
  return parseNativeText(text);
}


export function mergeIntoMember(text: string, patch: NativeObject): string | null {
  const parsed = parseMember(text);
  if (!parsed.value) return null;
  return dumpMember({ ...parsed.value, ...patch });
}







export function memberYamlCompletionSource(options: {
  kind: MemberKind;
  language: HelpLanguage;
  references: SqlReference[];
  snippets: SqlSnippet[];
}) {
  const { kind, language, references, snippets } = options;
  const parameters = memberParameters(kind, language);
  const inSql = referenceCompletionSource(references, snippets);
  return (context: CompletionContext): CompletionResult | null => {
    const line = context.state.doc.lineAt(context.pos);
    const before = line.text.slice(0, context.pos - line.from);
    const value = /^(type|format):\s*(\w*)$/.exec(before);
    if (value) {
      const choices = value[1] === "type" ? MEMBER_TYPES[kind] : MEMBER_FORMATS[kind];
      return {
        from: context.pos - value[2].length,
        options: choices.map((label) => ({ label, type: "enum" })),
      };
    }
    const key = /^(\w*)$/.exec(before);
    if (key && (key[1] || context.explicit))
      return {
        from: line.from,
        options: parameters.map((item) => ({
          label: item.key,
          apply: `${item.key}: `,
          info: item.info,
          type: "property",
        })),
        validFor: /^\w*$/,
      };

    const result = inSql(context);
    if (!result) return null;
    const { exclusive: _exclusive, ...rest } = result;
    return rest;
  };
}
