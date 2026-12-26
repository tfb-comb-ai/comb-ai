










const FEATURES = [
  "completionItems",
  "hovers",
  "documentSymbols",
  "links",
  "documentHighlights",
  "rename",
  "colors",
  "foldingRanges",
  "diagnostics",
  "selectionRanges",
  "documentFormattingEdits",
  "documentRangeFormattingEdits",
] as const;

interface HtmlNamespace {
  htmlDefaults: { setModeConfiguration(config: Record<string, boolean>): void };
}

export function disableHtmlLanguageService(html: HtmlNamespace): void {
  html.htmlDefaults.setModeConfiguration(
    Object.fromEntries(FEATURES.map((feature) => [feature, false])),
  );
}
