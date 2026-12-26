import { translate } from "@/i18n/runtime";


export const fixText = {
  title: () => translate("host:m_223cfa960108"),
  missing: (v0: number | string) => translate("host:m_6888c156c121", { v0 }),
  maybe: (v0: number | string) => translate("host:m_a3edf4d82b37", { v0 }),
  useIt: () => translate("host:m_63014a764999"),
  replaceWith: () => translate("host:m_59421bdf4f10"),
  pick: () => translate("host:m_b39b31a9c448"),
  fixAll: (v0: number | string) => translate("host:m_31ddec4ec6ee", { v0 }),
  preview: () => translate("host:m_13d61fea9f17"),
  apply: () => translate("host:m_259124a63841"),
  unchanged: () => translate("host:m_f27b12f38e12"),
  cannot: (v0: number | string) => translate("host:m_b15ffc407157", { v0 }),
  removeHint: () => translate("host:m_f8807dc62305"),
  savedToDraft: () => translate("host:m_42ac1076ee44"),
  fix: () => translate("host:m_37a693925054"),
  reading: () => translate("host:m_af11ef35d03e"),
  location: (v0: number | string) => translate("host:m_42950c98f4a8", { v0 }),
};
