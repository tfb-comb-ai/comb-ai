












import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { strToU8, zipSync } from "fflate";
import { chromium } from "playwright";

import { captureDownloadUploads } from "./download-center-capture.mjs";
import { installVisualFixtures } from "./visual-fixtures.mjs";

const base = process.env.SHOT_BASE || "http://127.0.0.1:5173";
const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name) =>
  readFileSync(join(here, "../lib/assistant/attachments/__fixtures__", name));
const SID = "88888888-8888-4888-8888-888888888888";
const now = () => new Date().toISOString();
const until = async (check, what, ms = 60_000) => {
  const end = Date.now() + ms;
  for (;;) {
    const found = check();
    if (found) return found;
    if (Date.now() > end) throw new Error(`等不到：${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};
const sseHeaders = { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" };
const say = (text) =>
  [
    { type: "start" },
    { type: "start-step" },
    { type: "text-start", id: "t1" },
    { type: "text-delta", id: "t1", delta: text },
    { type: "text-end", id: "t1" },
    { type: "finish-step" },
    { type: "finish" },
  ]
    .map((e) => `data: ${JSON.stringify(e)}\n\n`)
    .join("") + "data: [DONE]\n\n";


function bmp() {
  const row = Buffer.from([0, 0, 255, 0, 255, 0, 0, 0]);
  const pixels = Buffer.concat([row, row]);
  const header = Buffer.alloc(54);
  header.write("BM", 0);
  header.writeUInt32LE(54 + pixels.length, 2);
  header.writeUInt32LE(54, 10);
  header.writeUInt32LE(40, 14);
  header.writeInt32LE(2, 18);
  header.writeInt32LE(2, 22);
  header.writeUInt16LE(1, 26);
  header.writeUInt16LE(24, 28);
  header.writeUInt32LE(pixels.length, 34);
  return Buffer.concat([header, pixels]);
}


const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const xlsx = (png) =>
  Buffer.from(
    zipSync({
      "xl/workbook.xml": strToU8(
        `<workbook ${NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="销售" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>`,
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        `<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>区域</t></is></c><c r="B1"><v>1234.5</v></c></row></sheetData></worksheet>`,
      ),
      "xl/media/image1.png": new Uint8Array(png),
    }),
  );


const model = (id, label, modalities, isDefault = false) => ({
  id,
  label,
  provider: "公司网关",
  context_window: 128000,
  max_output_tokens: 8192,
  is_default: isDefault,
  input_modalities: modalities,
});
const options = {
  models: [model("1", "文字模型", ["text"], true), model("2", "识图模型", ["text", "image"])],
  default_model: "1",
  examples: [],
};
const summary = {
  id: SID,
  title: "附件",
  title_source: "auto",
  space_id: null,
  archived: false,
  created_at: now(),
  updated_at: now(),
  last_message_at: now(),
  generating: false,
};
const uploads = [];
const chats = [];
const messages = [];
let created = false;
let failNextUpload = false;
let fullNextUpload = false;
let holdUpload = null;
let holdChat = null;
let steerCalls = 0;
const nameOf = (id) => uploads.find((u) => u.id === id)?.name;
const stored = (part) => {
  if (part.type !== "data-attachment") return part;
  const row = uploads.find((u) => u.id === part.data.id);
  return {
    type: part.type,
    data: {
      id: row.id,
      name: row.name,
      mediaType: row.type,
      size: row.bytes.length,
      kind: row.kind,
      source: row.source,
      ...(row.thumbnail ? { thumbnail: row.thumbnail } : {}),
    },
  };
};
const gate = () => {
  let release;
  const promise = new Promise((resolve) => (release = resolve));
  return { promise, release };
};

const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-gpu"],
  ...(process.env.SHOT_CHROME ? { executablePath: process.env.SHOT_CHROME } : {}),
});
const context = await browser.newContext({
  viewport: { width: 1400, height: 950 },
  locale: "zh-CN",
});
await installVisualFixtures(context);

await context.route(/\/api\/v1\/spaces\/[^/]+\/files(\?|$)/, (route) =>
  route.fulfill({ json: { items: [], total: 0, limit: 200, offset: 0 } }),
);
await context.route("**/api/v1/assistant/**", async (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace("/api/v1/assistant", "");
  const method = request.method();
  if (path === "/options") return route.fulfill({ json: options });
  if (path === "/sessions" && method === "GET")
    return route.fulfill({ json: created ? [summary] : [] });
  if (path === "/sessions" && method === "POST") {
    created = true;
    return route.fulfill({ status: 201, json: summary });
  }
  if (path === `/sessions/${SID}` && method === "GET")
    return route.fulfill({ json: { session: summary, summary: null, messages } });
  if (path === `/sessions/${SID}/context`)
    return route.fulfill({
      json: { used_tokens: 100, window: 10000, compacted: false, summary: null, kept_from: null },
    });
  if (path === `/sessions/${SID}/shares`) return route.fulfill({ json: [] });
  if (path === `/sessions/${SID}/attachments` && method === "GET")
    return route.fulfill({
      json: uploads.map((u) => ({
        id: u.id,
        name: u.name,
        media_type: u.type,
        size: u.bytes.length,
        kind: u.kind,
        source: u.source,
        has_text: Boolean(u.text),
      })),
    });
  if (path === `/sessions/${SID}/attachments` && method === "POST") {
    if (fullNextUpload) {
      fullNextUpload = false;
      return route.fulfill({
        status: 413,
        json: {
          error: { code: "SESSION_ATTACHMENTS_FULL", message: "这个会话的附件合计超过 200MB" },
        },
      });
    }
    const holding = holdUpload;
    holdUpload = null;
    if (holding) await holding.promise;
    if (failNextUpload) {
      failNextUpload = false;
      return route.fulfill({
        status: 500,
        json: { error: { code: "INTERNAL", message: "存储暂时不可用" } },
      });
    }
    const form = await new Response(request.postDataBuffer(), {
      headers: { "content-type": request.headers()["content-type"] },
    }).formData();
    const file = form.get("file");
    const row = {
      id: randomUUID(),
      name: file.name,
      type: file.type,
      bytes: Buffer.from(await file.arrayBuffer()),
      kind: form.get("kind"),
      source: form.get("source"),
      text: form.get("text"),
      thumbnail: form.get("thumbnail"),
    };
    uploads.push(row);
    return route.fulfill({
      json: {
        id: row.id,
        name: row.name,
        media_type: row.type,
        size: row.bytes.length,
        kind: row.kind,
        source: row.source,
        thumbnail: row.thumbnail || null,
        has_text: Boolean(row.text),
      },
    });
  }
  const raw = path.match(/^\/sessions\/[^/]+\/attachments\/([^/]+)\/raw$/);
  if (raw) {
    const row = uploads.find((u) => u.id === raw[1]);
    return route.fulfill({ status: 200, contentType: row.type, body: row.bytes });
  }
  if (path === `/sessions/${SID}/steer`) steerCalls += 1;
  if (path === `/sessions/${SID}/steer`)
    return route.fulfill({ status: 500, json: { error: { message: "不该插话" } } });
  if (path === "/chat" && method === "POST") {
    const body = request.postDataJSON();
    chats.push(body);
    const user = body.messages[0];
    messages.push({
      id: user.id,
      parent_id: messages.at(-1)?.id ?? null,
      role: "user",
      parts: user.parts.map(stored),
      status: "complete",
      created_at: now(),
      siblings: [user.id],
    });
    const hold = holdChat;
    holdChat = null;
    if (hold) await hold.promise;
    const id = randomUUID();
    messages.push({
      id,
      parent_id: user.id,
      role: "assistant",
      parts: [{ type: "text", text: `收到 ${chats.length}` }],
      status: "complete",
      created_at: now(),
      siblings: [id],
    });
    return route.fulfill({ status: 200, headers: sseHeaders, body: say(`收到 ${chats.length}`) });
  }
  return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
});

await context.route("**/api/v1/admin/ai-**", (route) => {
  const path = new URL(route.request().url()).pathname.replace("/api/v1/admin", "");
  if (path === "/ai-providers")
    return route.fulfill({
      json: [
        {
          id: 1,
          name: "公司网关",
          base_url: "https://llm.example.com/v1",
          has_key: true,
          enabled: true,
          sort_order: 0,
          models: [
            {
              id: 2,
              provider_id: 1,
              model: "vision-x",
              label: "识图模型",
              enabled: true,
              context_window: 128000,
              max_output_tokens: 8192,
              temperature: null,
              visibility: { roles: [], user_ids: [] },
              sort_order: 0,
              input_modalities: ["text", "image"],
              updated_at: now(),
            },
          ],
        },
      ],
    });
  if (path === "/ai-settings")
    return route.fulfill({ json: { default_model_id: 2, daily_token_quota: null } });
  return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: path } } });
});
const nextDownload = await captureDownloadUploads(context);

const page = await context.newPage();
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));
const responses = [];

const shot = (name) =>
  process.env.SHOT_DIR && page.screenshot({ path: join(process.env.SHOT_DIR, name) });
page.on("response", (r) => responses.push({ url: r.url(), status: r.status() }));


await page.setContent('<div style="width:40px;height:30px;background:#2a7"></div>');
const png = await page.screenshot({ clip: { x: 0, y: 0, width: 40, height: 30 } });

await page.goto(`${base}/ai`, { waitUntil: "domcontentloaded", timeout: 180_000 });
const composer = page.locator('[data-slot="composer-editor"]').first();
await composer.waitFor({ timeout: 180_000 });

const draftChips = page.locator('[data-slot="composer-editor"] [data-mention-kind="file"]');
const draftLabels = () => draftChips.evaluateAll((els) => els.map((e) => e.innerText.trim()));
const draftValue = () => page.locator('input[name="message"]').last().inputValue();
const fileIdsOf = (text) => [...text.matchAll(/\(file:([^)]+)\)/g)].map((m) => m[1]);

const typeAtEnd = async (text) => {
  await composer.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(text);
};
const warning = page.locator('[data-slot="no-vision-warning"]');
const waitParsed = (count) =>
  page.waitForFunction(
    (n) => {
      const chips = document.querySelectorAll(
        '[data-slot="composer-editor"] [data-mention-kind="file"]',
      );
      return chips.length === n && [...chips].every((c) => c.dataset.status === "ready");
    },
    count,
    { timeout: 120_000 },
  );

const dispatchFiles = (type, files, { selector = '[data-slot="composer-editor"]', text } = {}) =>
  page.evaluate(
    ({ type, files, selector, text }) => {
      const dt = new DataTransfer();
      if (text) dt.setData("text/plain", text);
      for (const f of files)
        dt.items.add(
          new File([Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0))], f.name, {
            type: f.type,
          }),
        );
      const target = document.querySelector(selector);
      const event =
        type === "drop"
          ? new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true })
          : new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    },
    {
      selector,
      text,
      type,
      files: files.map((f) => ({ name: f.name, type: f.type, b64: f.buffer.toString("base64") })),
    },
  );


const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
await dispatchFiles("drop", [{ name: "销售.xlsx", type: XLSX_TYPE, buffer: xlsx(png) }]);

{
  const choice = page.locator('[data-dialog="upload-choice"]');
  await choice.locator('[data-use="online"]').click();
  await choice.locator('[data-slot="upload-choice-confirm"]').click();
}
await waitParsed(2);
assert.deepEqual(await draftLabels(), ["销售.xlsx", "销售.xlsx-image1.png"]);
await warning.waitFor();
assert.match(await warning.innerText(), /不能识图/);


const chooser = page.waitForEvent("filechooser");
await page.locator('[data-slot="add-attachment"]').click();
await (
  await chooser
).setFiles([
  { name: "two-pages.pdf", mimeType: "application/pdf", buffer: fixture("two-pages.pdf") },
  { name: "cjk-cmap.pdf", mimeType: "application/pdf", buffer: fixture("cjk-cmap.pdf") },
  { name: "照片.png", mimeType: "image/png", buffer: png },
  { name: "扫描.bmp", mimeType: "image/bmp", buffer: bmp() },
]);
await dispatchFiles("paste", [{ name: "粘贴.png", type: "image/png", buffer: png }]);
await waitParsed(7);
assert.equal(await draftChips.count(), 7);
await shot("composer.png");


await typeAtEnd("核对这几份");
await composer.press("Enter");
await until(() => chats.length === 1, "第一次 /chat");
const byName = Object.fromEntries(uploads.map((u) => [u.name, u]));
assert.deepEqual(
  uploads.map((u) => u.name),
  [
    "销售.xlsx",
    "销售.xlsx-image1.png",
    "two-pages.pdf",
    "cjk-cmap.pdf",
    "照片.png",
    "扫描.png",
    "粘贴.png",
  ],
);
assert.ok(uploads.every((u) => u.source === "upload"));
assert.equal(byName["销售.xlsx"].kind, "document");
assert.match(byName["销售.xlsx"].text, /<excel filename="销售.xlsx">[\s\S]*区域,1234.5/);
assert.equal(byName["销售.xlsx-image1.png"].kind, "image");
assert.equal(byName["销售.xlsx-image1.png"].type, "image/png");

assert.match(byName["two-pages.pdf"].text, /Hello Page One[\s\S]*Second Page Text/);
assert.match(byName["cjk-cmap.pdf"].text, /上海金额/, "中文 PDF 要靠 /pdfjs/cmaps 才解得出");
assert.match(byName["two-pages.pdf"].thumbnail, /^data:image\/(png|jpeg);base64,/);
assert.equal(byName["照片.png"].kind, "image");
assert.match(byName["照片.png"].thumbnail, /^data:image\//);
assert.equal(byName["扫描.png"].type, "image/png", "bmp 在浏览器里转成 png 再上传");
assert.equal(byName["扫描.png"].kind, "image");
assert.deepEqual([...byName["扫描.png"].bytes.subarray(1, 4)], [0x50, 0x4e, 0x47]);
assert.ok(
  responses.some((r) => /\/pdfjs\/cmaps\/.+\.bcmap$/.test(r.url) && r.status === 200),
  "字符映射从本站 /pdfjs/cmaps 取到",
);
assert.ok(
  responses.some((r) => /pdf\.worker/.test(r.url) && r.status === 200),
  `pdfjs worker 从本站加载：${responses.filter((r) => /pdf/.test(r.url)).map((r) => r.url)}`,
);
const sent = chats[0].messages[0].parts;

assert.equal(sent[0].type, "text");
assert.match(sent[0].text, /核对这几份$/);
assert.deepEqual(
  fileIdsOf(sent[0].text),
  uploads.map((u) => u.id),
);

assert.deepEqual(
  sent.slice(1),
  uploads.map((u) => ({ type: "data-attachment", data: { id: u.id } })),
);


const messageChips = page.locator(
  '[data-slot="message-attachments"] [data-slot="attachment-chip"]',
);
await page.getByText("收到 1", { exact: true }).waitFor();
const sentTags = page.locator('[data-slot="user-text"] [data-mention-kind="file"]');
assert.equal(await sentTags.count(), 7);
assert.equal(await messageChips.count(), 4, "图片在上面另有缩略图");
assert.ok((await page.locator('[data-slot="message-attachments"] img').count()) >= 4);
assert.equal(await draftChips.count(), 0);
await shot("message.png");
assert.equal(await page.locator('input[name="message"]').last().inputValue(), "");
const download = nextDownload();
await sentTags.filter({ hasText: "two-pages.pdf" }).click();
assert.equal((await download).title, "two-pages.pdf");


await dispatchFiles("drop", [{ name: "再看.png", type: "image/png", buffer: png }]);
await waitParsed(1);
failNextUpload = true;
await typeAtEnd("再看一张");
await composer.press("Enter");
await page
  .locator('[data-slot="composer-editor"] [data-mention-kind="file"][data-status="failed"]')
  .waitFor();
await page
  .getByText(/附件上传失败：存储暂时不可用/)
  .first()
  .waitFor();
assert.equal(chats.length, 1, "上传失败时不发半条消息");
assert.match(await draftValue(), /再看一张$/);
await composer.press("Enter");
await until(() => chats.length === 2, "重试后的 /chat");
assert.equal(uploads.at(-1).name, "再看.png");
assert.deepEqual(
  chats[1].messages[0].parts.map((p) => p.type),
  ["text", "data-attachment"],
);


await page.getByText("收到 2", { exact: true }).waitFor();
await dispatchFiles("drop", [{ name: "只发图.png", type: "image/png", buffer: png }]);
await waitParsed(1);
await warning.waitFor();

await page.locator('[data-slot="model-picker"]').click();
await page.getByRole("menuitem", { name: /识图模型/ }).click();
await warning.waitFor({ state: "detached" });
await composer.press("Enter");
await until(() => chats.length === 3, "只有附件的 /chat");
assert.equal(chats[2].model, "2");

assert.deepEqual(
  chats[2].messages[0].parts.map((p) => p.type),
  ["text", "data-attachment"],
);
assert.match(chats[2].messages[0].parts[0].text, /^@\[只发图\.png\]\(file:[^)]+\)$/);


await page.getByText("收到 3", { exact: true }).waitFor();
const held = gate();
holdChat = held;
await composer.fill("先问一句");
await composer.press("Enter");
await until(() => chats.length === 4, "生成中的那一轮");
await dispatchFiles("drop", [{ name: "排队.png", type: "image/png", buffer: png }]);
await waitParsed(1);
await typeAtEnd("带图排队");
await composer.press("Enter");
const queued = page.locator('[data-slot="queue-chip"]');
await queued.waitFor();
assert.match(await queued.innerText(), /带图排队/);
assert.equal(await queued.locator("svg.lucide-paperclip").count(), 1);
assert.equal(uploads.at(-1).name, "排队.png", "排队前已经上传");
assert.equal(steerCalls, 0, "带附件的消息不插话");
held.release();
await until(() => chats.length === 5, "排队的消息发出");
assert.deepEqual(
  chats[4].messages[0].parts.map((p) => [p.type, p.text ?? nameOf(p.data.id)]),
  [
    ["text", `@[排队.png](file:${uploads.at(-1).id}) 带图排队`],
    ["data-attachment", "排队.png"],
  ],
);



await page.getByText("收到 5", { exact: true }).waitFor();
await composer.click();
await dispatchFiles("paste", [{ name: "image.png", type: "image/png", buffer: png }], {
  text: "区域\t金额\n华东\t12",
});
await page.waitForTimeout(300);
assert.equal(await draftChips.count(), 0, "Excel 单元格不变成图片附件");
assert.equal(await draftValue(), "区域\t金额\n华东\t12");
await composer.fill("");


const XLS = { name: "老表.xls", type: "application/vnd.ms-excel", buffer: Buffer.alloc(64) };
assert.equal(
  await dispatchFiles("drop", [XLS], { selector: '[data-slot="conversation-view"]' }),
  true,
  "拖到对话区被拦下",
);
await waitParsed(1);

await draftChips.first().locator('[data-slot="attachment-unreadable"]').waitFor();
await draftChips.first().hover();
await page
  .locator('[data-slot="mention-unreadable"]')
  .filter({ hasText: /xlsx 或 csv/ })
  .waitFor();
await page.mouse.move(0, 0);

await dispatchFiles("drop", [{ name: "销售.xlsx", type: XLSX_TYPE, buffer: xlsx(png) }]);
await waitParsed(3);

await draftChips
  .filter({ hasText: /^销售\.xlsx$/ })
  .locator('[data-slot="mention-remove"]')
  .dispatchEvent("mousedown");
await until(async () => (await draftChips.count()) === 1, "Excel 和拆出来的图片一起移除");
assert.deepEqual(await draftLabels(), ["老表.xls"]);


fullNextUpload = true;
await typeAtEnd("看看老表");
await composer.press("Enter");
await page
  .getByText(/这个对话的附件总量已满/)
  .first()
  .waitFor();
assert.equal(chats.length, 5);


const heldUpload = gate();
holdUpload = heldUpload;
const before = uploads.length;
await composer.press("Enter");
await page
  .locator('[data-slot="composer-editor"] [data-mention-kind="file"][data-status="busy"]')
  .waitFor();
await page.evaluate(() => window.next.router.push("/"));
await page.waitForURL(`${base}/`, { timeout: 120_000 });
heldUpload.release();
await until(() => uploads.length === before + 1, "隐藏期间上传完成");
await page.waitForTimeout(500);
await page.evaluate(() => window.next.router.push("/ai"));
await page.waitForURL(`${base}/ai`, { timeout: 120_000 });
await composer.waitFor();
assert.equal(chats.length, 5, "隐藏期间传完的不自动发出去");
assert.equal(await page.locator('[data-slot="add-attachment"]').isDisabled(), false);
assert.equal(await draftChips.locator('[data-slot="mention-remove"]').count(), 1);
await composer.press("Enter");
await until(() => chats.length === 6, "回来之后再点发送");
assert.equal(uploads.length, before + 1, "已经传好的不传第二次");
assert.deepEqual(
  chats[5].messages[0].parts.map((p) => [p.type, p.text ?? nameOf(p.data.id)]),
  [
    ["text", `@[老表.xls](file:${uploads.at(-1).id}) 看看老表`],
    ["data-attachment", "老表.xls"],
  ],
);


await page.getByText("收到 6", { exact: true }).waitFor();
const sentXls = sentTags.filter({ hasText: "老表.xls" });
await sentXls.locator('[data-slot="attachment-unreadable"]').waitFor();
await page.locator('[data-slot="conversation-menu"]').click();
await page.getByRole("menuitem", { name: /分享/ }).click();
await page.locator('[data-slot="share-attachments-note"]').waitFor();
await page.keyboard.press("Escape");


await page.goto(`${base}/settings/ai-provider`, {
  waitUntil: "domcontentloaded",
  timeout: 180_000,
});
const row = page.locator('[data-slot="model-row"][data-model="vision-x"]');
await row.waitFor({ timeout: 120_000 });
await row.getByRole("button", { name: /^(编辑|Edit)$/ }).click();
const vision = page.locator("#model-can-see-image");
await vision.waitFor();
assert.equal(await vision.getAttribute("aria-checked"), "true");
await page.getByText(/能识图（可以接收图片）|Can read images/).waitFor();

if (process.env.SHOT_OUT) await page.screenshot({ path: process.env.SHOT_OUT });
await browser.close();
const blocking = problems.filter(
  (p) => !/Failed to load resource|status of (404|401|500)/i.test(p),
);
assert.deepEqual(blocking, [], `页面有报错:\n${blocking.join("\n")}`);
const seen = (re) => responses.find((r) => re.test(r.url))?.url;
console.log(`pdfjs worker: ${seen(/pdf\.worker/)}\ncmap: ${seen(/\/pdfjs\/cmaps\//)}`);
console.log("✅ assistant-attachments-smoke 通过");
