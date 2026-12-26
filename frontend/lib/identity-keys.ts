import type { KeyRuleIn } from "./contracts.gen";









export type KeyCell = "off" | "whole" | "before_at";


export const DEFAULT_KEY_CLAIM = "email";


export type KeyMap = Record<string, KeyRuleIn>;


export function cellToRule(
  cell: KeyCell,
  claim: string = DEFAULT_KEY_CLAIM,
): KeyRuleIn | undefined {
  if (cell === "off") return undefined;
  return { claim: claim.trim() || DEFAULT_KEY_CLAIM, take: cell };
}


export function ruleToCell(rule: KeyRuleIn | undefined): KeyCell {
  return rule ? rule.take : "off";
}


export function withRule(
  map: KeyMap | undefined,
  keyId: string,
  rule: KeyRuleIn | undefined,
): KeyMap {
  const next = { ...map };
  if (rule) next[keyId] = rule;
  else delete next[keyId];
  return next;
}


export function keyMapEqual(a: KeyMap | undefined, b: KeyMap | undefined): boolean {
  const left = a ?? {};
  const right = b ?? {};
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) => {
    const other = right[key];
    return other !== undefined && other.claim === left[key].claim && other.take === left[key].take;
  });
}


export function keyMapIsComplete(map: KeyMap | undefined): boolean {
  return Object.values(map ?? {}).every((rule) => rule.claim.trim() !== "");
}

const KEY_ID = /^[a-z][a-z0-9_]{0,31}$/;

const BUILTIN_KEY_IDS = new Set(["code", "email", "name"]);


export function isValidKeyId(id: string): boolean {
  return KEY_ID.test(id) && !BUILTIN_KEY_IDS.has(id);
}
