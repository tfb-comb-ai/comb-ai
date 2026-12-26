import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { sql } from "@codemirror/lang-sql";
import { yaml } from "@codemirror/lang-yaml";
import type { Extension } from "@codemirror/state";

import { languageFor, type CodeLanguage } from "@/lib/code-repo";


export const LANGUAGES: Record<CodeLanguage, () => Extension> = {
  sql: () => sql(),
  python: () => python(),
  html: () => html(),
  javascript: () => javascript({ jsx: true }),
  typescript: () => javascript({ jsx: true, typescript: true }),
  css: () => css(),
  yaml: () => yaml(),
  json: () => json(),
  markdown: () => markdown(),
  text: () => [],
};

export const languageExtension = (path: string): Extension => LANGUAGES[languageFor(path)]();


export const fenceLanguageExtension = (lang: string): Extension =>
  languageExtension(
    `x.${({ python: "py", typescript: "ts", javascript: "js", yml: "yaml" } as Record<string, string>)[lang] ?? lang}`,
  );
