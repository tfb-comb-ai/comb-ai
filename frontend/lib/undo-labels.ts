
import { translate } from "@/i18n/runtime";

import type { listChanges } from "./undo-history";

type Changes = ReturnType<typeof listChanges>;

const names = (list: string[]) =>
  list.length <= 2
    ? list.join("、")
    : translate("host:m_03de0565e3f6", { v0: list.slice(0, 2).join("、"), v1: list.length });


export function changePhrases(noun: string, changes: Changes): string[] {
  return [
    changes.added.length
      ? translate("host:m_a732fddd48c0", { v0: noun, v1: names(changes.added) })
      : "",
    changes.removed.length
      ? translate("host:m_27cd836f2859", { v0: noun, v1: names(changes.removed) })
      : "",
    changes.changed.length
      ? translate("host:m_d276432fc5df", { v0: noun, v1: names(changes.changed) })
      : "",
  ].filter(Boolean);
}


export const joinPhrases = (phrases: string[], fallback: string) =>
  phrases.length ? phrases.slice(0, 2).join("；") + (phrases.length > 2 ? "…" : "") : fallback;


export const NOUN = {
  table: () => translate("host:m_c35f80840b4b"),
  view: () => translate("host:m_1c5c06713870"),
  dimension: () => translate("host:m_4fa164bacd53"),
  measure: () => translate("host:m_105181cf0135"),
  join: () => translate("host:m_748cd875b23a"),
  node: () => translate("host:m_2410d860f093"),
  edge: () => translate("host:m_fdc2e8ffaaa6"),
  variable: () => translate("host:m_a772fa4ebe36"),
  field: () => translate("host:m_49ecd0e342d6"),
  tile: () => translate("host:m_4bc306c9bed8"),
  tab: () => translate("host:m_74aeb534d9f1"),
  calculation: () => translate("host:m_e44976409a5d"),
};
