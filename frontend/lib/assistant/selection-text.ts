import { translate } from "@/i18n/runtime";

type V = string | number;


export const sbt = {
  bar: () => translate("host:m_0ebc9149babe"),
  edit: () => translate("host:m_3ac30f55cebe"),
  ask: () => translate("host:m_2f7d082d5c9e"),
  polish: () => translate("host:m_8a5ab07cb9ce"),
  shorten: () => translate("host:m_75fc0214e453"),
  translate: () => translate("host:m_a52a08335185"),
  explain: () => translate("host:m_7948c2fd28e1"),
  summarize: () => translate("host:m_04830193b408"),
  copy: () => translate("host:m_63d90d977348"),
  copied: () => translate("host:m_8f6f8d979c98"),
  addToChat: () => translate("host:m_b9d37ada331e"),
  send: () => translate("host:m_edecf0ae6e51"),
  editHint: () => translate("host:m_ec5771f63a09"),
  askHint: () => translate("host:m_5e7b947d899a"),
  polishPrompt: () => translate("host:m_9a1898537f72"),
  shortenPrompt: () => translate("host:m_7c265b356c13"),
  translateEdit: () => translate("host:m_b4336fd774a4"),
  editPrompt: (v0: V) => translate("host:m_6a08f36b82e4", { v0 }),
  explainPrompt: () => translate("host:m_35f546fcc4a1"),
  translateAsk: () => translate("host:m_acbec152bdec"),
  summarizePrompt: () => translate("host:m_686068fd5fef"),
  quoteFrom: (v0: V, v1: V) => translate("host:m_ab73d646d974", { v0, v1 }),
};





export function quickPrompts(editable: boolean, sheet = false): [string, string][] {
  if (sheet)
    return editable
      ? []
      : [
          [sbt.explain(), sbt.explainPrompt()],
          [sbt.summarize(), sbt.summarizePrompt()],
        ];
  return editable
    ? [
        [sbt.polish(), sbt.polishPrompt()],
        [sbt.shorten(), sbt.shortenPrompt()],
        [sbt.translate(), sbt.translateEdit()],
      ]
    : [
        [sbt.explain(), sbt.explainPrompt()],
        [sbt.translate(), sbt.translateAsk()],
        [sbt.summarize(), sbt.summarizePrompt()],
      ];
}
