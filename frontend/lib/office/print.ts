import type { DocDocument } from "./vendor/what-iff/docx/univer-doc-types";


export function printHtml(html: string): void {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-modals allow-same-origin");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  frame.srcdoc = html;
  frame.onload = () => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    setTimeout(() => frame.remove(), 60_000);
  };
  document.body.appendChild(frame);
}






const escape = (text: string) =>
  text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

const page = (title: string, body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${escape(title)}</title><style>
body{font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;margin:24px;color:#111}
table{border-collapse:collapse;font-size:11px}td{border:1px solid #ccc;padding:2px 6px;white-space:nowrap}
h1{font-size:16px}p{margin:0 0 8px;line-height:1.6;font-size:13px}
@page{margin:12mm}</style></head><body>${body}</body></html>`;

export function sheetPrintHtml(title: string, sheet: string, values: unknown[][]): string {
  const rows = values
    .map(
      (row) =>
        `<tr>${row.map((cell) => `<td>${escape(cell === null || cell === undefined ? "" : String(cell))}</td>`).join("")}</tr>`,
    )
    .join("");
  return page(title, `<h1>${escape(sheet)}</h1><table>${rows}</table>`);
}

export function docxPrintHtml(title: string, doc: DocDocument): string {
  const stream = doc.body.dataStream ?? "";
  const paragraphs = doc.body.paragraphs ?? [];
  const out: string[] = [];
  let start = 0;
  for (const paragraph of paragraphs) {

    // eslint-disable-next-line no-control-regex
    const text = stream.slice(start, paragraph.startIndex).replace(/[\u0000-\u001F]/g, "");
    start = paragraph.startIndex + 1;
    const styleId = (paragraph as { paragraphStyle?: { namedStyleType?: number } }).paragraphStyle
      ?.namedStyleType;

    const heading =
      styleId === 2
        ? 1
        : styleId === 3
          ? 2
          : typeof styleId === "number" && styleId >= 4 && styleId <= 8
            ? Math.min(6, styleId - 3)
            : 0;
    if (!text.trim()) continue;
    out.push(heading ? `<h${heading}>${escape(text)}</h${heading}>` : `<p>${escape(text)}</p>`);
  }
  return page(title, out.join(""));
}
