import { translate } from "@/i18n/runtime";





type V = string | number;

export const ait = {
  approve: () => translate("host:m_25e7536769fc"),
  approvalHint: () => translate("host:m_d31fc1ace782"),
  cardMeta: (v0: V, v1: V) => translate("host:m_9edbe74b7f60", { v0, v1 }),
  openFile: () => translate("host:m_4c8a4e3da39e"),
  fixedNotes: (v0: V) => translate("host:m_32fc7091850b", { v0 }),
  previewing: () => translate("host:m_7dcbba5d121d"),
  previewFailed: (v0: V) => translate("host:m_36e303014faa", { v0 }),
  moreCells: (v0: V) => translate("host:m_5c63b25d7150", { v0 }),
  verdictReady: (v0: V) => translate("host:m_2d841796554b", { v0 }),
  verdictAlready: () => translate("host:m_2ceffa60abeb"),
  verdictConflict: (v0: V) => translate("host:m_9c401ae9aabc", { v0 }),
  verdictInvalid: (v0: V) => translate("host:m_847fdad04e49", { v0 }),
  execUnavailable: () => translate("host:m_7792b8198191"),
  checkingRecord: () => translate("host:m_6b72c3d6855c"),
  recordUnknown: () => translate("host:m_175beec308c8"),
  tellAssistant: () => translate("host:m_cd9c090783b0"),
  savedVersion: (v0: V) => translate("host:m_1d4480d0d591", { v0 }),
  readback: () => translate("host:m_c9bb4aa8924d"),
  undoTooLate: () => translate("host:m_7ff32102f743"),
  addToChat: () => translate("host:m_b9d37ada331e"),
  addToChatHint: () => translate("host:m_08991e4bcbad"),
  selectFirst: () => translate("host:m_bd80d9f89ee5"),
  noComposer: () => translate("host:m_8a46f4ffdcc2"),
  officeSelection: () => translate("host:m_63bf92edcf5f"),
  paragraphLabel: (v0: V) => translate("host:m_8320ec32e1b5", { v0 }),
  paragraphsLabel: (v0: V, v1: V) => translate("host:m_8542c6c13803", { v0, v1 }),
  lineLabel: (v0: V) => translate("host:m_bf9bc473addf", { v0 }),
  linesLabel: (v0: V, v1: V) => translate("host:m_c770f5766304", { v0, v1 }),
  afterLine: (v0: V) =>
    Number(v0) === 0
      ? translate("host:m_3d67a21a5a54")
      : translate("host:m_8649215cc389", { v0 }),
  slideLabel: (v0: V) => translate("host:m_553857e37dac", { v0 }),
  slideElementsLabel: (v0: V, v1: V) => translate("host:m_9b76e2a3809e", { v0, v1 }),
  sourcesTitle: () => translate("host:m_7f55a8689745"),
  sourceAsOf: (v0: V) => translate("host:m_359373226a40", { v0 }),
  refresh: () => translate("host:m_aee887434131"),
  refreshHint: () => translate("host:m_64f6102d3b19"),
  refreshNoRequest: () => translate("host:m_62ddfd605bec"),
  refreshNote: (v0: V) => translate("host:m_b77ddc820d1d", { v0 }),
  refreshed: (v0: V) => translate("host:m_9c1bff52ba79", { v0 }),
  refreshedTruncated: (v0: V) => translate("host:m_18708c3e7a5c", { v0 }),
  refreshFailed: () => translate("host:m_6106f0a12583"),
  saveAsOffice: () => translate("host:m_b1c7f08638ab"),
  savedAsOffice: (v0: V) => translate("host:m_1835ba01a6e3", { v0 }),
  officeApplied: () => translate("host:m_51349f48135a"),
  fromQueryNote: () => translate("host:m_6c1e7a26bfce"),

  impactLossy: () => translate("host:m_4aefefd46216"),
  impactProblems: () => translate("host:m_b1cedd5a2ab2"),
  impactUnchecked: () => translate("host:m_4bd835d90cdc"),
  resultProblems: () => translate("host:m_fa3b3072b022"),

  deckMeta: (v0: V) => translate("host:m_0e286053a4b6", { v0 }),
  deckDownload: () => translate("host:m_4673a2306165"),
  deckNotChecked: () => translate("host:m_41c36c24c66c"),
  deckNotCheckedWhy: (v0: V) => translate("host:m_02bcda2ed270", { v0 }),
  deckFindings: () => translate("host:m_1a33a18eac6c"),
  deckWhole: () => translate("host:m_1a245e1a56d9"),
  deckFailed: (v0: V) => translate("host:m_7aee83498139", { v0 }),
};


export function opLabel(op: string): string {

  const names: Record<string, () => string> = {
    replace_text: () => translate("host:m_f57e4df9eb58"),
    replace_lines: () => translate("host:m_1425858691c1"),
    insert_lines: () => translate("host:m_c128d5829684"),
  };
  return names[op]?.() ?? op;
}
