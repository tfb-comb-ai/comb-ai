import { translate } from "@/i18n/runtime";


export const copyText = {
  copy: () => translate("host:m_63d90d977348"),
  title: (v0: number | string) => translate("host:m_77fe01349bf6", { v0 }),
  intro: () => translate("host:m_47380849221d"),
  code: () => translate("host:m_baca46bc172e"),
  withDatasets: () => translate("host:m_43fc46024781"),
  withReports: () => translate("host:m_05d0f3492113"),
  check: () => translate("host:m_978e275133d1"),
  checking: () => translate("host:m_6b72c3d6855c"),
  willCopy: () => translate("host:m_9d4236965699"),
  copiedTables: (v0: number | string) => translate("host:m_98b7cfa988b2", { v0 }),
  shared: (v0: number | string) => translate("host:m_6043d6cc6ce2", { v0 }),
  queued: () => translate("host:m_dcfe2b09ada9"),
  copiedFrom: (v0: number | string) => translate("host:m_88cccb6c5ce3", { v0 }),
  bannerHint: () => translate("host:m_7f03d48b82da"),
  replace: () => translate("host:m_9ea28cbf417b"),
  deleteCopy: () => translate("host:m_57aefa80bba8"),
};
