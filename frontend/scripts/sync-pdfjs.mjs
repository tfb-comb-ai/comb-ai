


import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dest = resolve(root, "public/pdfjs");
rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
for (const name of ["cmaps", "standard_fonts"])
  cpSync(resolve(root, "node_modules/pdfjs-dist", name), resolve(dest, name), { recursive: true });
console.log("pdfjs CMap / standard font assets prepared locally.");
