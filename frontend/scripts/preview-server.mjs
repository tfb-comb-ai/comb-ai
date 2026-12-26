












import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { Readable } from "node:stream";

const root = path.resolve(process.env.PREVIEW_ROOT ?? "out");
const port = Number(process.env.PORT ?? 5173);
const api = process.env.NEXT_PUBLIC_API_TARGET ?? "http://127.0.0.1:8000";
const assistant = process.env.ASSISTANT_TARGET ?? "http://127.0.0.1:8001";
const officePro = process.env.OFFICE_PRO_TARGET || "";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",

  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};

const PEV2_HEADERS = {
  "content-security-policy":
    "sandbox allow-scripts; frame-ancestors 'self'; connect-src 'none'; default-src 'self' 'unsafe-inline' data:",
  "x-content-type-options": "nosniff",
};

async function file(candidate) {

  const full = path.join(root, candidate);
  if (full !== root && !full.startsWith(root + path.sep)) return null;
  const info = await stat(full).catch(() => null);
  return info?.isFile() ? full : null;
}

async function serveStatic(req, res, pathname) {
  let found = null;
  for (const candidate of [pathname, `${pathname}.html`, `${pathname}/index.html`]) {
    if ((found = await file(candidate))) break;
  }
  const status = found ? 200 : 404;
  found ??= await file("/404.html");
  if (!found) return res.writeHead(404).end();
  res.writeHead(status, {
    "content-type": TYPES[path.extname(found)] ?? "application/octet-stream",

    "cache-control": pathname.startsWith("/_next/static/")
      ? "public, max-age=31536000, immutable"
      : "no-cache",

    ...(pathname.startsWith("/vendor/pev2") ? PEV2_HEADERS : {}),


    ...(pathname.startsWith("/page-kit/fonts/") ? { "access-control-allow-origin": "*" } : {}),
  });
  if (req.method === "HEAD") return res.end();
  createReadStream(found).pipe(res);
}

async function proxy(req, res, target) {
  const headers = { ...req.headers };

  if (target === officePro && req.headers.host) headers["x-forwarded-host"] = req.headers.host;
  delete headers.host;
  delete headers.connection;
  try {
    const upstream = await fetch(target + req.url, {
      method: req.method,
      headers,
      body: req.method === "GET" || req.method === "HEAD" ? undefined : Readable.toWeb(req),
      duplex: "half",
      redirect: "manual",
    });
    const out = {};
    upstream.headers.forEach((value, key) => {

      if (key !== "content-encoding" && key !== "content-length") out[key] = value;
    });
    const cookies = upstream.headers.getSetCookie?.() ?? [];
    if (cookies.length) out["set-cookie"] = cookies;
    res.writeHead(upstream.status, out);
    if (!upstream.body) return res.end();
    Readable.fromWeb(upstream.body).pipe(res);
  } catch (error) {
    res.writeHead(502, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: { code: "BAD_GATEWAY", message: String(error) } }));
  }
}

const server = http
  .createServer((req, res) => {
    const { pathname } = new URL(req.url, "http://preview");
    if (officePro && pathname.startsWith("/office-pro/")) return void proxy(req, res, officePro);
    if (pathname.startsWith("/api/v1/assistant/")) return void proxy(req, res, assistant);
    if (pathname.startsWith("/api/")) return void proxy(req, res, api);
    let decoded;
    try {
      decoded = decodeURIComponent(pathname).replace(/\/+$/, "") || "/index";
    } catch {
      return void res.writeHead(400).end();
    }
    void serveStatic(req, res, decoded === "/" ? "/index" : decoded);
  })
  .listen(port, "0.0.0.0", () =>
    console.log(
      `preview: ${root} on :${port} → api ${api}, assistant ${assistant}` +
        (officePro ? `, office-pro ${officePro}` : ""),
    ),
  );


server.on("upgrade", (req, socket, head) => {
  if (!officePro || !req.url?.startsWith("/office-pro/")) return void socket.destroy();
  const target = new URL(officePro);
  const up = net.connect(Number(target.port || 80), target.hostname, () => {
    const headers = { ...req.headers, host: target.host, "x-forwarded-host": req.headers.host };
    up.write(
      `${req.method} ${req.url} HTTP/1.1\r\n` +
        Object.entries(headers)
          .map(([k, v]) => `${k}: ${v}`)
          .join("\r\n") +
        "\r\n\r\n",
    );
    if (head?.length) up.write(head);
    up.pipe(socket);
    socket.pipe(up);
  });
  up.on("error", () => socket.destroy());
  socket.on("error", () => up.destroy());
});
