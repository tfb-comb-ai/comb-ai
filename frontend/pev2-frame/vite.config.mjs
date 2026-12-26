







import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";


function classicScriptForOpaqueOrigin() {
  return {
    name: "classic-script-for-opaque-origin",
    enforce: "post",
    transformIndexHtml: (html) =>
      html
        .replace(/<script type="module" crossorigin /g, "<script defer ")
        .replace(/<link rel="stylesheet" crossorigin /g, '<link rel="stylesheet" '),
  };
}

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  base: "./",
  plugins: [classicScriptForOpaqueOrigin()],
  build: {
    outDir: "../public/vendor/pev2",
    emptyOutDir: true,
    modulePreload: false,
    cssCodeSplit: false,

    chunkSizeWarningLimit: 1000,
    rolldownOptions: { output: { format: "iife" } },
  },
});
