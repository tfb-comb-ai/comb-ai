// 梳子自己写的：what-iff 的 text-dom.ts 引用 core/utils/escape-html，那份没有搬来，这里补一个同名函数。
const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Text safe to put into HTML, both as content and inside a quoted attribute. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, ch => ESCAPES[ch]);
}
