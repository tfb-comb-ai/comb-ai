import { readFileSync } from "node:fs";
import { join } from "node:path";



const breakpoints = JSON.parse(
  readFileSync(join(process.cwd(), "lightdash/frontend/styles/responsiveBreakpoints.json"), "utf8"),
);












const SCOPE = ".lightdash-root";
const SCHEME = "[data-mantine-color-scheme";
const SCHEME_WITH_ROOT = /(:root|:host)?\[data-mantine-color-scheme/g;
const scopedScheme = (prefix, match, root) =>
  root ? `${prefix}${SCHEME}` : `:where(${prefix})${SCHEME}`;
const DOCUMENT_ROOT = /^(:root|:host|html|body)$/;
const LIGHTDASH_CSS = [
  /\/node_modules\/@mantine\//,
  /\/node_modules\/(leaflet|react-grid-layout|react-resizable|@uiw|highlight\.js|monaco-editor|tippy\.js)\//,
  /\/lightdash\/frontend\/.*(?<!\.module)\.css$/,
];

export default {
  plugins: {
    "postcss-preset-mantine": {},
    "postcss-simple-vars": {
      variables: {
        ...breakpoints,
        "mantine-breakpoint-xs": "36em",
        "mantine-breakpoint-sm": "48em",
        "mantine-breakpoint-md": "62em",
        "mantine-breakpoint-lg": "75em",
        "mantine-breakpoint-xl": "88em",
      },
    },
    "postcss-prefix-selector": {
      prefix: SCOPE,
      includeFiles: LIGHTDASH_CSS,
      transform: (prefix, selector) => {
        if (selector.includes(SCHEME))
          return selector.replace(SCHEME_WITH_ROOT, (match, root) =>
            scopedScheme(prefix, match, root),
          );
        if (selector.includes(prefix)) return selector;
        return DOCUMENT_ROOT.test(selector) ? prefix : `:where(${prefix}) ${selector}`;
      },
    },
    "@tailwindcss/postcss": {},
  },
};
