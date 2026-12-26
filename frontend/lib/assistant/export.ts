






import { strToU8, zipSync } from "fflate";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";

import { api } from "@/lib/api";

import { artifactFromPart } from "./artifacts";
import { ATTACHMENT_PART, type AttachmentRef } from "./attachments/refs";
import { carriedOf } from "./carried";
import { fileIdsIn, plainText } from "./mentions";
import { parseReceipt } from "./receipt";
import type { ReportSegment } from "./report";
import type { UiPart } from "./tool-groups";

export type TableData = {
  columns: { id: string; label: string }[];
  rows: Record<string, string>[];
};

export type ReportExport = {
  title: string;
  segments: ReportSegment[];

  charts: Map<number, string | Uint8Array>;
  tables: Map<number, TableData>;
  fetchedAt: Date | null;
  labels: { dataAsOf: string; chartMissing: string; tableEmpty: string };
};






export async function assertExportable(modelIds: Iterable<string>): Promise<void> {
  for (const id of new Set(modelIds))
    await api.get<void>(`/query/export/check?model_id=${encodeURIComponent(id)}`);
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");





const SCHEMA = {
  ...defaultSchema,
  tagNames: (defaultSchema.tagNames ?? []).filter((tag) => tag !== "img"),
  protocols: { ...defaultSchema.protocols, href: ["http", "https", "mailto"] },
};
const processor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkRehype)
  .use(rehypeSanitize, SCHEMA)
  .use(rehypeStringify);

export async function markdownToHtml(markdown: string): Promise<string> {
  return String(await processor.process(markdown));
}

function tableToHtml(table: TableData, empty: string): string {
  if (!table.rows.length) return `<p class="note">${escapeHtml(empty)}</p>`;
  const head = table.columns.map((c) => `<th>${escapeHtml(c.label)}</th>`).join("");
  const rows = table.rows
    .map(
      (row) =>
        `<tr>${table.columns.map((c) => `<td>${escapeHtml(row[c.id] ?? "")}</td>`).join("")}</tr>`,
    )
    .join("");
  return `<table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
}

const CSS =
  "body{font:14px/1.7 system-ui,-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem;color:#1f2328}" +
  "table{border-collapse:collapse;width:100%;margin:1rem 0}th,td{border:1px solid #d0d7de;padding:.4rem .6rem;text-align:left}" +
  "td{font-variant-numeric:tabular-nums}th{background:#f6f8fa}img{max-width:100%}.note{color:#656d76}.asof{color:#656d76;font-size:12px}";

export async function reportToHtml(report: ReportExport): Promise<string> {
  const parts: string[] = [];
  for (const segment of report.segments) {
    if (segment.kind === "markdown") parts.push(await markdownToHtml(segment.text));
    else if (segment.kind === "chart") {
      const image = report.charts.get(segment.index);
      parts.push(
        typeof image === "string" && image.startsWith("data:image/")
          ? `<p><img alt="" src="${escapeHtml(image)}"></p>`
          : `<p class="note">${escapeHtml(report.labels.chartMissing)}</p>`,
      );
    } else {
      const table = report.tables.get(segment.index);
      parts.push(
        table
          ? tableToHtml(table, report.labels.tableEmpty)
          : tableToHtml({ columns: [], rows: [] }, report.labels.tableEmpty),
      );
    }
  }
  const asOf = report.fetchedAt ? `<p class="asof">${escapeHtml(report.labels.dataAsOf)}</p>` : "";
  return (
    `<!doctype html><html><head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>${escapeHtml(report.title)}</title><style>${CSS}</style></head><body>${asOf}${parts.join("\n")}</body></html>`
  );
}

const cell = (text: string) => text.replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ");

function tableToMarkdown(table: TableData, empty: string): string {
  if (!table.rows.length) return `_${empty}_`;
  const head = `| ${table.columns.map((c) => cell(c.label)).join(" | ")} |`;
  const rule = `| ${table.columns.map(() => "---").join(" | ")} |`;
  const rows = table.rows.map(
    (row) => `| ${table.columns.map((c) => cell(row[c.id] ?? "")).join(" | ")} |`,
  );
  return [head, rule, ...rows].join("\n");
}


export function reportToMarkdownZip(report: ReportExport): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const out: string[] = [];
  if (report.fetchedAt) out.push(`_${report.labels.dataAsOf}_`, "");
  for (const segment of report.segments) {
    if (segment.kind === "markdown") out.push(segment.text, "");
    else if (segment.kind === "chart") {
      const image = report.charts.get(segment.index);
      if (image instanceof Uint8Array) {
        const name = `charts/chart-${segment.index}.png`;
        files[name] = image;
        out.push(`![](${name})`, "");
      } else out.push(`_${report.labels.chartMissing}_`, "");
    } else {
      const table = report.tables.get(segment.index);
      out.push(tableToMarkdown(table ?? { columns: [], rows: [] }, report.labels.tableEmpty), "");
    }
  }
  files["report.md"] = strToU8(out.join("\n"));
  return zipSync(files);
}





export function conversationToMarkdown(
  messages: { role: "user" | "assistant" | "system"; parts: UiPart[] }[],
  meta?: { title: string; exportedAt: Date },
): string {
  const blocks: string[] = meta
    ? [`# ${meta.title}`, `> ${meta.exportedAt.toISOString().slice(0, 16).replace("T", " ")} UTC`]
    : [];
  for (const message of messages) {
    const lines: string[] = [];
    const inline = new Set(
      message.role === "user"
        ? message.parts.flatMap((p) => (p.type === "text" ? fileIdsIn(String(p.text ?? "")) : []))
        : [],
    );
    for (const part of message.parts) {
      if (part.type === "text" && String(part.text ?? "").trim()) {
        const text = String(part.text);

        const receipt = message.role === "user" ? parseReceipt(text) : null;
        const carried = message.role === "user" ? carriedOf(text) : null;
        if (receipt)
          lines.push(
            `> ✅ ${receipt.items.map((i) => `${i.kind} ${i.code}：${i.status}`).join("；")}`,
          );
        else if (carried) lines.push(`> 📎 ${carried.summary.split("\n").join("\n> ")}`);
        else lines.push(message.role === "user" ? plainText(text) : text);
      } else if (part.type === ATTACHMENT_PART) {

        const id = (part.data as AttachmentRef | undefined)?.id;
        if (id && inline.has(id)) continue;
        lines.push(`> 📎 ${(part.data as AttachmentRef | undefined)?.name ?? ""}`);
      } else if (part.type === "data-steer") {
        const steer = part.data as { text?: string } | undefined;
        lines.push(`> ↳ 插话：${steer?.text ?? ""}`);
      } else if (part.type === "tool-continue_writing") {
        continue;
      } else if (part.type === "tool-make_chart") {
        const input = part.input as { chart?: { title?: string } } | undefined;
        lines.push(`> 📈 ${input?.chart?.title ?? "chart"}`);
      } else if (part.type === "tool-write_artifact" || part.type === "tool-edit_artifact") {
        const artifact = artifactFromPart(part);
        if (artifact) lines.push(`> 📄 ${artifact.title}（v${artifact.version}）`);
      } else if (part.type.startsWith("tool-")) lines.push(`> 🔧 ${part.type.slice(5)}`);
    }
    if (lines.length)
      blocks.push(`## ${message.role === "user" ? "👤" : "🤖"}\n\n${lines.join("\n\n")}`);
  }
  return blocks.join("\n\n");
}
