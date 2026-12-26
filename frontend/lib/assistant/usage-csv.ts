import type { AiUsageRow } from "@/lib/contracts.gen";








const cell = (value: string | number): string => {
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export function usageCsv(rows: AiUsageRow[], keyHeader: string, labelHeader?: string): string {
  const header = [
    keyHeader,
    ...(labelHeader ? [labelHeader] : []),
    "input_tokens",
    "cache_read_tokens",
    "cache_write_tokens",
    "output_tokens",
    "requests",
    "estimated_requests",
  ];
  const lines = rows.map((r) =>
    [
      r.key,
      ...(labelHeader ? [r.label] : []),
      r.input_tokens ?? 0,
      r.cache_read_tokens ?? 0,
      r.cache_write_tokens ?? 0,
      r.output_tokens ?? 0,
      r.requests ?? 0,
      r.estimated_requests ?? 0,
    ]
      .map(cell)
      .join(","),
  );
  return "\ufeff" + [header.map(cell).join(","), ...lines].join("\r\n");
}
