import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dest = resolve(root, "public/vendor/perspective");
mkdirSync(dest, { recursive: true });
for (const name of ["client", "server", "viewer", "viewer-datagrid", "viewer-charts"])
  cpSync(
    resolve(root, "node_modules/@perspective-dev", name, "dist"),
    resolve(dest, name, "dist"),
    { recursive: true, filter: (src) => !src.endsWith(".map") && !src.endsWith(".d.ts") },
  );
writeFileSync(
  resolve(dest, "bootstrap.js"),
  `import perspective from './client/dist/cdn/perspective.js';
import viewer from './viewer/dist/cdn/perspective-viewer.js';
import './viewer-datagrid/dist/cdn/perspective-viewer-datagrid.js';
import './viewer-charts/dist/cdn/perspective-viewer-charts.js';
try {
 perspective.init_client(fetch(new URL('./client/dist/wasm/perspective-js.wasm',import.meta.url)));
 perspective.init_server(fetch(new URL('./server/dist/wasm/perspective-server.wasm',import.meta.url)));
 viewer.init_client(fetch(new URL('./viewer/dist/wasm/perspective-viewer.wasm',import.meta.url)));
 window.shuziPerspective=perspective;
 window.dispatchEvent(new Event('shuzi-perspective-ready'));
} catch(e) { window.dispatchEvent(new CustomEvent('shuzi-perspective-error',{detail:String(e)})); }
`,
);
console.log("Perspective browser assets prepared locally.");
