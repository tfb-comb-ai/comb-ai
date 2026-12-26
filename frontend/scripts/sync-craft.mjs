
















import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import YAML from "yaml";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = resolve(root, "../assistant/craft/versions.yml");
const genPath = resolve(root, "lib/craft-versions.gen.ts");
const dest = resolve(root, "public/craft");
const cache = resolve(process.env.CRAFT_CACHE || resolve(root, "node_modules/.cache/craft"));
const mirror = (process.env.CRAFT_MIRROR || "").replace(/\/+$/, "");


const ghProxy = process.env.CRAFT_GITHUB_PROXY || "";
const MARKER = ".craft-verified";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");


function fromManifest(pick) {
  const doc = YAML.parse(readFileSync(manifestPath, "utf8"));
  const apps = {};
  for (const [app, spec] of Object.entries(doc.apps ?? {})) {
    if (pick && !pick[app]) continue;
    const want = pick ? pick[app] : spec.current;
    const entry = (spec.versions ?? []).find((v) => v.version === want);
    if (!entry) throw new Error(`assistant/craft/versions.yml: ${app} 的 ${want} 不在 versions 里`);
    if (!pick && !["stable", "trial"].includes(entry.status))
      throw new Error(
        `assistant/craft/versions.yml: ${app} ${entry.version} 是 ${entry.status}，current 只能是 stable / trial`,
      );
    if (!/^[0-9a-f]{64}$/.test(entry.web?.sha256 ?? "") || !entry.web?.file)
      throw new Error(`assistant/craft/versions.yml: ${app} ${entry.version} 的网页包没有 sha256`);
    apps[app] = { version: entry.version, file: entry.web.file, sha256: entry.web.sha256 };
  }
  for (const app of Object.keys(pick ?? {}))
    if (!apps[app]) throw new Error(`assistant/craft/versions.yml: 没有应用 ${app}`);
  const [id, font] = Object.entries(doc.fonts ?? {})[0] ?? [];
  if (!font || !/^[0-9a-f]{64}$/.test(font.sha256 ?? ""))
    throw new Error("assistant/craft/versions.yml: fonts 里要有一份带 sha256 的中文字体");
  const base = font.path.split("/").pop();
  const file = base.replace(/(\.[^.]+)$/, `-${font.sha256.slice(0, 8)}$1`);
  return {
    apps,
    font: {
      id,
      file,
      repo: font.repo,
      commit: font.commit,
      path: font.path,
      sha256: font.sha256,
      for: font.for ?? [],
    },
  };
}

function render(data) {
  return (
    "/* 由 scripts/sync-craft.mjs 按 assistant/craft/versions.yml 生成，请勿手改。重新生成：node scripts/sync-craft.mjs */\n\n" +
    "/** Craft 套件当前用的版本（网页包在 /craft/<app>@<version>/）和补给 WordCraft / DeckCraft 的中文字体（/craft/fonts/<file>）。 */\n" +
    `export const CRAFT = ${JSON.stringify(data, null, 2)} as const;\n`
  );
}

function fromGenerated() {
  const text = readFileSync(genPath, "utf8");
  const json = text.match(/export const CRAFT = (\{[\s\S]*\}) as const;/)?.[1];
  if (!json) throw new Error(`${genPath} 读不出 CRAFT`);
  return JSON.parse(json);
}

async function download(url, expected, what) {
  let bytes;


  const IDLE_MS = 60_000;
  const ctrl = new AbortController();
  let idle = setTimeout(() => ctrl.abort(new Error(`${IDLE_MS / 1000} 秒没收到数据`)), IDLE_MS);
  const touch = () => {
    clearTimeout(idle);
    idle = setTimeout(() => ctrl.abort(new Error(`${IDLE_MS / 1000} 秒没收到数据`)), IDLE_MS);
  };
  console.log(`Craft: 下载 ${what}：${url}`);
  try {
    const res = await fetch(url, { redirect: "follow", signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const total = Number(res.headers.get("content-length")) || 0;
    const chunks = [];
    let got = 0;
    let last = Date.now();
    for await (const chunk of res.body) {
      touch();
      chunks.push(chunk);
      got += chunk.length;
      if (Date.now() - last > 15_000) {
        last = Date.now();
        const mb = (n) => (n / 1048576).toFixed(1);
        console.log(`Craft:   ${what} 已下 ${mb(got)} MB${total ? ` / ${mb(total)} MB` : ""}`);
      }
    }
    bytes = new Uint8Array(Buffer.concat(chunks));
  } catch (error) {
    error = ctrl.signal.aborted ? ctrl.signal.reason : error;
    throw new Error(
      `下载 ${what} 失败：${url}（${error.message}）；期望 sha256 ${expected}。内网可设 CRAFT_MIRROR`,
    );
  } finally {
    clearTimeout(idle);
  }
  const got = sha256(bytes);
  if (got !== expected)
    throw new Error(`${what} 的 sha256 对不上：${url}\n  期望 ${expected}\n  实际 ${got}`);
  return bytes;
}


async function fetchFirst(urls, expected, what) {
  let last;
  for (const url of urls) {
    try {
      return await download(url, expected, what);
    } catch (error) {
      last = error;
      console.log(`Craft: ${error.message}`);
    }
  }
  throw last;
}

const sources = (mirrored, github) =>
  [mirror && `${mirror}/${mirrored}`, ghProxy && `${ghProxy}${github}`, !mirror && github].filter(
    Boolean,
  );


async function cached(file, expected, what, urls) {
  const path = join(cache, file);
  if (existsSync(path)) {
    const bytes = new Uint8Array(readFileSync(path));
    if (sha256(bytes) === expected) return bytes;
  }
  const bytes = await fetchFirst(urls, expected, what);
  mkdirSync(cache, { recursive: true });

  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, bytes);
  renameSync(tmp, path);
  return bytes;
}

function zipOf(app, spec) {
  const github = `https://github.com/storytold/${app}/releases/download/v${spec.version}/${spec.file}`;
  return cached(
    spec.file,
    spec.sha256,
    `${app} ${spec.version} 网页包`,
    sources(`${app}/v${spec.version}/${spec.file}`, github),
  );
}


function entries(zip) {
  const files = {};
  for (const [name, data] of Object.entries(unzipSync(zip))) {
    if (name.endsWith("/")) continue;
    const rel = name.split("/").slice(1).join("/");
    if (!rel || rel.split("/").includes("..")) continue;
    files[rel] = data;
  }
  return files;
}

function listFiles(dir, prefix = "") {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (rel === MARKER) return [];
    return statSync(path).isDirectory() ? listFiles(path, rel) : [rel];
  });
}

function matches(dir, files) {
  const onDisk = listFiles(dir);
  if (onDisk.length !== Object.keys(files).length) return false;
  return onDisk.every(
    (rel) => files[rel] && sha256(readFileSync(join(dir, rel))) === sha256(files[rel]),
  );
}

async function syncApp(app, spec) {
  const dir = join(dest, `${app}@${spec.version}`);
  const marker = join(dir, MARKER);
  if (existsSync(marker) && readFileSync(marker, "utf8").trim() === spec.sha256) return "present";
  const files = entries(await zipOf(app, spec));
  if (existsSync(dir) && matches(dir, files)) {
    writeFileSync(marker, `${spec.sha256}\n`);
    return "verified";
  }
  rmSync(dir, { recursive: true, force: true });
  for (const [rel, data] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), data);
  }
  writeFileSync(marker, `${spec.sha256}\n`);
  return "extracted";
}

async function syncFont(font) {
  const path = join(dest, "fonts", font.file);
  if (existsSync(path) && sha256(readFileSync(path)) === font.sha256) return "present";
  const rel = `${font.repo}/${font.commit}/${font.path}`;
  const bytes = await cached(
    font.file,
    font.sha256,
    `字体 ${font.id}`,
    sources(rel, `https://raw.githubusercontent.com/${rel}`),
  );
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
  return "downloaded";
}


function cspHashes(data) {
  const hashes = new Set();
  for (const [app, spec] of Object.entries(data.apps)) {
    const html = readFileSync(join(dest, `${app}@${spec.version}`, "index.html"), "utf8");
    for (const m of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g))
      hashes.add(`'sha256-${createHash("sha256").update(m[1], "utf8").digest("base64")}'`);
  }
  return [...hashes].join(" ");
}

function cspPolicy(data) {
  return (
    `default-src 'self'; script-src 'self' 'wasm-unsafe-eval' ${cspHashes(data)}; connect-src 'self'; ` +
    `img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-ancestors 'self'`
  );
}

const cspConf = (csp) =>
  "# 由 scripts/sync-craft.mjs 生成（nginx.conf 的 location ^~ /craft/ 引用），请勿手改\n" +
  `add_header Content-Security-Policy "${csp}" always;\n` +
  "add_header X-Content-Type-Options nosniff always;\n";

const argAfter = (flag) => {
  const i = process.argv.indexOf(flag);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const only = argAfter("--only");
const check = process.argv.includes("--check");
const haveManifest = existsSync(manifestPath);
if (check) {
  if (!haveManifest) throw new Error(`没有 ${manifestPath}`);
  const want = render(fromManifest());
  if (!existsSync(genPath) || readFileSync(genPath, "utf8") !== want) {
    console.error(
      "lib/craft-versions.gen.ts 和 assistant/craft/versions.yml 不一致：跑 node scripts/sync-craft.mjs 重新生成",
    );
    process.exit(1);
  }
  console.log("lib/craft-versions.gen.ts matches assistant/craft/versions.yml.");
} else if (only) {
  const pick = Object.fromEntries(only.split(",").map((s) => s.trim().split("@")));
  const data = fromManifest(pick);
  const done = [];
  for (const [app, spec] of Object.entries(data.apps))
    done.push(`${app}@${spec.version} ${await syncApp(app, spec)}`);
  done.push(`${data.font.file} ${await syncFont(data.font)}`);
  const out = argAfter("--csp-out");
  if (out) writeFileSync(resolve(out), cspConf(cspPolicy(data)));
  console.log("Craft web builds verified:", done.join(", "));
} else {
  const data = haveManifest ? fromManifest() : fromGenerated();
  if (haveManifest) {
    const text = render(data);
    if (!existsSync(genPath) || readFileSync(genPath, "utf8") !== text)
      writeFileSync(genPath, text);
  }
  const done = [];
  for (const [app, spec] of Object.entries(data.apps))
    done.push(`${app}@${spec.version} ${await syncApp(app, spec)}`);
  done.push(`${data.font.file} ${await syncFont(data.font)}`);
  writeFileSync(resolve(root, "craft-csp.conf"), cspConf(cspPolicy(data)));
  console.log("Craft web builds prepared locally:", done.join(", "));
}
