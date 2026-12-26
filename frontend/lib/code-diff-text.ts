import { translate } from "@/i18n/runtime";


export const t = {
  diffLabel: () => translate("host:m_bc4b2dbbb77b"),
  diffOff: () => translate("host:m_204417ce78b2"),
  diffLive: () => translate("host:m_d01feaf5c7fa"),
  diffSaved: () => translate("host:m_1bd91a7d0c53"),
  diffCount: (v0: number | string) => translate("host:m_4c5f8656ccd1", { v0 }),
  diffSame: () => translate("host:m_38443ddc70b8"),
  diffNew: () => translate("host:m_aafaad30868f"),
  diffPrev: () => translate("host:m_256af965f313"),
  diffNext: () => translate("host:m_b8e7b9db9f33"),
  viewOps: () => translate("host:m_e559eb1ee8c0"),
  viewWhole: () => translate("host:m_38d524fc6cfb"),
  viewChanges: () => translate("host:m_06c7262cc31a"),
  hideChanges: () => translate("host:m_02cdbadb0ede"),
  wholeHint: () => translate("host:m_a01044c1eeac"),
  changesFallback: () => translate("host:m_6e99abfdb1fe"),
  changesUnavailable: () => translate("host:m_474d1b5795e9"),
  changesLoading: () => translate("host:m_6ff14d460ba5"),
  diffSameSaved: () => translate("host:m_b6aafdfe53fb"),
};
