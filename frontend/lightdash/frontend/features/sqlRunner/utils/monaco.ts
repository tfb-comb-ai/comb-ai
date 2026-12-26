// @ts-nocheck
// SHUZI-SHIM





import * as monaco from "monaco-editor";
import type { editor } from "monaco-editor";
import { disableHtmlLanguageService } from "@/lightdash/adapter/monaco/htmlMode";



disableHtmlLanguageService(monaco.languages.html);

export const MONACO_DEFAULT_OPTIONS: editor.IStandaloneEditorConstructionOptions = {
  automaticLayout: true,
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  wordWrap: "on",
  tabSize: 2,
  fontSize: 13,
  renderLineHighlight: "none",
  overviewRulerLanes: 0,
  padding: { top: 8, bottom: 8 },
  scrollbar: { verticalScrollbarSize: 8, horizontalScrollbarSize: 8 },
};


export const getMonacoLanguage = (_warehouseType?: string): string => "sql";


export const registerMonacoLanguage = (): void => undefined;

export const getLightdashMonacoTheme = (
  mode: "light" | "dark",
): Pick<editor.IStandaloneThemeData, "rules" | "colors"> =>
  mode === "dark"
    ? {
        rules: [
          { token: "keyword", foreground: "c4b5fd" },
          { token: "string", foreground: "6ee7b7" },
          { token: "number", foreground: "fcd34d" },
          { token: "comment", foreground: "9ca3af", fontStyle: "italic" },
          { token: "operator", foreground: "e5e7eb" },
        ],
        colors: {
          "editor.background": "#1a1b1e",
          "editor.foreground": "#c1c2c5",
          "editorLineNumber.foreground": "#6b7280",
          "editorLineNumber.activeForeground": "#c1c2c5",
          "editor.lineHighlightBackground": "#25262b",
          "editor.selectionBackground": "#364fc766",
          "editorGutter.background": "#1a1b1e",
          "editorWidget.background": "#25262b",
        },
      }
    : {
        rules: [
          { token: "keyword", foreground: "7c3aed" },
          { token: "string", foreground: "047857" },
          { token: "number", foreground: "b45309" },
          { token: "comment", foreground: "6b7280", fontStyle: "italic" },
          { token: "operator", foreground: "374151" },
        ],
        colors: {
          "editor.background": "#ffffff",
          "editor.foreground": "#1f2933",
          "editorLineNumber.foreground": "#9ca3af",
          "editorLineNumber.activeForeground": "#374151",
          "editor.lineHighlightBackground": "#f8fafc",
          "editor.selectionBackground": "#bfdbfe",
          "editorGutter.background": "#ffffff",
          "editorWidget.background": "#ffffff",
        },
      };


export const registerCustomCompletionProvider = () => ({ dispose: () => undefined });
export const generateTableCompletions = () => [];
