
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import assert from "node:assert/strict";
const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const require = createRequire(root + "/package.json");
const { build } = await import(require.resolve("rolldown"));
const { chromium } = require("playwright");
const tmp = await mkdtemp(join(tmpdir(), "shuzi-identity-component-"));
const shims = {
  "next/navigation": `export const usePathname = () => '/'; export const useRouter = () => ({push(){}});`,
  "@/i18n/provider": `export const useLocale = () => ({ t: key => key });`,
  "@/components/space-provider": `export const useSpace = () => ({ current: null });`,
  "@/lib/api": `const actor = () => localStorage.getItem('shuzi.access_token') || 'alice';
    export const api = {
      async get(path) { const id = actor(); if(path === '/auth/me') await new Promise(resolve => setTimeout(resolve, 50)); if(path === '/auth/me') return { tenant_id:'default', actor_type:'user', actor_id:id }; return { locale:'zh-CN', page_open_mode:window.F.modes[id] }; },
      async put(path, body, signal) {
        const id = actor();
        window.F.saves.push({ id, mode:body.page_open_mode });
        // 服务端可以已接收请求；取消客户端等待不等于回滚已提交的服务端操作。
        const response = (async () => {
          if(id === 'alice' && window.F.delayAlice) await new Promise(resolve => window.F.release = resolve);
          window.F.modes[id] = body.page_open_mode;
          return { locale:'zh-CN', page_open_mode:window.F.modes[id] };
        })();
        return new Promise((resolve, reject) => {
          const abort = () => {
            window.F.aborts.push(id);
            reject(new DOMException('The request was aborted', 'AbortError'));
          };
          if(signal?.aborted) return abort();
          signal?.addEventListener('abort', abort, {once:true});
          response.then(resolve, reject).finally(() => signal?.removeEventListener('abort', abort));
        });
      }
    };`,
};
await writeFile(
  join(tmp, "entry.tsx"),
  `
  import React from 'react';
  import { createRoot } from 'react-dom/client';
  import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
  import { PageOpeningProvider, usePageOpening } from '${root}/components/page-opening-provider.tsx';
  window.F = { modes: {alice:'app_tabs', bob:'app_tabs'}, saves:[], aborts:[], delayAlice:false };
  if (!localStorage.getItem('shuzi.access_token')) localStorage.setItem('shuzi.access_token','alice');
  function Consumer(){ const value = usePageOpening(); return <><output id='snapshot'>{JSON.stringify({ account:value.account, mode:value.mode, ready:value.ready, saving:value.saving })}</output><button id='browser' disabled={!value.ready || value.saving} onClick={()=>value.setMode('browser_tabs').catch(()=>{})}>browser</button><button id='app' disabled={!value.ready || value.saving} onClick={()=>value.setMode('app_tabs').catch(()=>{})}>app</button></>; }
  createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{staleTime:30000,refetchOnWindowFocus:false}}})}><PageOpeningProvider><Consumer/></PageOpeningProvider></QueryClientProvider>);
`,
);
await build({
  input: join(tmp, "entry.tsx"),
  output: { file: join(tmp, "bundle.js"), format: "iife" },
  platform: "browser",
  transform: { define: { "process.env.NODE_ENV": JSON.stringify("development") } },
  resolve: {
    alias: {
      "react-dom/client": require.resolve("react-dom/client"),
      "react/jsx-runtime": require.resolve("react/jsx-runtime"),
      react: require.resolve("react"),
      "@tanstack/react-query": require.resolve("@tanstack/react-query"),
      "@/lib/page-opening": root + "/lib/page-opening.ts",
    },
  },
  plugins: [
    {
      name: "fixture-shims",
      resolveId(id) {
        if (id in shims) return "\0" + id;
      },
      load(id) {
        if (id.startsWith("\0") && id.slice(1) in shims) return shims[id.slice(1)];
      },
    },
  ],
});
const bundle = await readFile(join(tmp, "bundle.js"));
const server = createServer((request, response) => {
  if (request.url === "/bundle.js") {
    response.setHeader("Content-Type", "application/javascript");
    response.end(bundle);
  } else {
    response.setHeader("Content-Type", "text/html");
    response.end('<div id="root"></div><script src="/bundle.js"></script>');
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch();
try {
  for (const lateSave of [false, true]) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const writer = await context.newPage();
    await page.goto(base);
    await writer.goto(base);
    await page.waitForFunction(
      () => JSON.parse(document.querySelector("#snapshot").textContent).ready,
    );
    if (lateSave) {
      await page.evaluate(() => (window.F.delayAlice = true));
      await page.locator("#browser").click();
      await page.waitForFunction(() => window.F.saves.length === 1);
    }
    await writer.evaluate(() => localStorage.setItem("shuzi.access_token", "bob"));
    try {
      await page.waitForFunction(
        () => {
          const value = JSON.parse(document.querySelector("#snapshot").textContent);
          return value.account === '["default","bob"]' && value.ready;
        },
        null,
        { timeout: 2000 },
      );
    } catch (error) {
      console.log("IDENTITY FAILURE", {
        lateSave,
        snapshot: await page.locator("#snapshot").textContent(),
      });
      throw error;
    }
    if (lateSave)
      await page.waitForFunction(() => window.F.aborts.includes("alice"), null, {
        timeout: 2000,
      });
    await page.locator("#browser").click();
    try {
      await page.waitForFunction(() => window.F.saves.some((save) => save.id === "bob"), null, {
        timeout: 2000,
      });
    } catch (error) {
      console.log("SAVE FAILURE", {
        lateSave,
        snapshot: await page.locator("#snapshot").textContent(),
        saves: await page.evaluate(() => window.F.saves),
      });
      throw error;
    }
    await page.waitForFunction(
      () => JSON.parse(document.querySelector("#snapshot").textContent).mode === "browser_tabs",
    );
    if (lateSave) {
      await page.locator("#app").click();
      await page.waitForFunction(
        () => JSON.parse(document.querySelector("#snapshot").textContent).mode === "app_tabs",
      );
      await page.evaluate(() => window.F.release());
      await page.waitForFunction(() => window.F.modes.alice === "browser_tabs");
      assert.equal(JSON.parse(await page.locator("#snapshot").textContent()).mode, "app_tabs");
    }
    await writer.evaluate(() => localStorage.setItem("shuzi.access_token", "alice"));
    await page.waitForFunction(
      (mode) => {
        const value = JSON.parse(document.querySelector("#snapshot").textContent);
        return value.account === '["default","alice"]' && value.ready && value.mode === mode;
      },
      lateSave ? "browser_tabs" : "app_tabs",
      { timeout: 2000 },
    );
    await context.close();
  }
  console.log(
    "PASS: actual PageOpeningProvider identity, canceled old mutation, late server commit and account-return races",
  );
} finally {
  await browser.close();
  server.close();
  await rm(tmp, { recursive: true, force: true });
}
