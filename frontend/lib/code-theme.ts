





import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";

const tone = (n: number, share = 88) =>
  `color-mix(in oklab, var(--chart-${n}) ${share}%, var(--foreground))`;

export const schemeEditorTheme = EditorView.theme({
  "&": {
    color: "var(--foreground)",
    backgroundColor: "var(--background)",
    fontSize: "13px",
    height: "100%",
  },
  ".cm-content": { fontFamily: "var(--font-mono)", caretColor: "var(--foreground)" },
  "&.cm-focused": { outline: "none" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--foreground)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection":
    { backgroundColor: "color-mix(in oklab, var(--primary) 22%, transparent)" },
  ".cm-gutters": {
    backgroundColor: "var(--background)",
    color: "var(--muted-foreground)",
    borderRight: "1px solid var(--border)",
  },
  ".cm-activeLine": { backgroundColor: "color-mix(in oklab, var(--muted) 55%, transparent)" },
  ".cm-activeLineGutter": {
    backgroundColor: "color-mix(in oklab, var(--muted) 55%, transparent)",
    color: "var(--foreground)",
  },
  ".cm-selectionMatch": { backgroundColor: "color-mix(in oklab, var(--chart-2) 25%, transparent)" },
  ".cm-searchMatch": {
    backgroundColor: "color-mix(in oklab, var(--chart-3) 30%, transparent)",
    outline: "1px solid color-mix(in oklab, var(--chart-3) 60%, transparent)",
  },
  ".cm-searchMatch.cm-searchMatch-selected": {
    backgroundColor: "color-mix(in oklab, var(--chart-1) 40%, transparent)",
  },
  ".cm-panels": {
    backgroundColor: "var(--card)",
    color: "var(--card-foreground)",
    borderColor: "var(--border)",
  },
  ".cm-panels input, .cm-panels button": { fontSize: "12px" },
  ".cm-tooltip": {
    backgroundColor: "var(--popover)",
    color: "var(--popover-foreground)",
    border: "1px solid var(--border)",
  },
  ".cm-foldPlaceholder": {
    backgroundColor: "var(--muted)",
    color: "var(--muted-foreground)",
    border: "none",
  },

  ".cm-line.cm-flash-line": {
    backgroundColor: "color-mix(in oklab, var(--chart-3) 28%, transparent)",
  },
});

export const schemeHighlight = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [tags.keyword, tags.operatorKeyword, tags.modifier], color: tone(1), fontWeight: "500" },
    { tag: [tags.string, tags.special(tags.string), tags.regexp], color: tone(2) },
    { tag: [tags.number, tags.bool, tags.null, tags.atom], color: tone(3) },
    { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: tone(4) },
    { tag: [tags.typeName, tags.className, tags.namespace], color: tone(5) },
    { tag: [tags.propertyName, tags.attributeName], color: tone(4, 70) },
    { tag: [tags.tagName], color: tone(1, 75) },
    {
      tag: [tags.comment, tags.lineComment, tags.blockComment],
      color: "var(--muted-foreground)",
      fontStyle: "italic",
    },
    { tag: [tags.heading], fontWeight: "700", color: tone(1) },
    { tag: [tags.link, tags.url], color: tone(2), textDecoration: "underline" },
    { tag: [tags.emphasis], fontStyle: "italic" },
    { tag: [tags.strong], fontWeight: "700" },
    { tag: [tags.invalid], color: "var(--destructive)" },
  ]),
);

export const schemeTheme = [schemeEditorTheme, schemeHighlight];
