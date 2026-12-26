import { translate } from "@/i18n/runtime";













export interface KvIssue {
  line: number;

  text: string;
  message: string;

  fatal: boolean;
}

export interface KvParsed {
  value: Record<string, string>;
  issues: KvIssue[];
}


const NAME = /^[^\s:=,]+$/;


function unquote(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length >= 2) {
    const head = trimmed[0];
    if ((head === '"' || head === "'") && trimmed.endsWith(head)) return trimmed.slice(1, -1);
  }
  return trimmed;
}


function splitAt(line: string): number {
  const spots = [line.indexOf(":"), line.indexOf("="), line.indexOf("\t")].filter((i) => i >= 0);
  return spots.length ? Math.min(...spots) : -1;
}

function fromJson(text: string): KvParsed | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;

  const value: Record<string, string> = {};
  const issues: KvIssue[] = [];
  for (const [key, raw] of Object.entries(parsed as Record<string, unknown>)) {
    if (raw !== null && typeof raw === "object") {

      issues.push({
        line: 0,
        text: key,
        message: translate("host:m_1c276b5a398d", {
          v0: key,
          v1: Array.isArray(raw)
            ? translate("host:m_685bb17fdb2b")
            : translate("host:m_53f92c063963"),
        }),
        fatal: true,
      });
      continue;
    }
    const text_ = raw === null ? "" : String(raw);
    if (/[\r\n]/.test(text_)) {
      issues.push({
        line: 0,
        text: key,
        message: translate("host:m_efacb7052706", { v0: key }),
        fatal: true,
      });
      continue;
    }
    value[key] = text_;
  }
  return { value, issues };
}










export function parseKvText(text: string): KvParsed {
  const asJson = fromJson(text);
  if (asJson) return asJson;

  const value: Record<string, string> = {};
  const issues: KvIssue[] = [];
  const seenAt = new Map<string, number>();

  text.split(/\r?\n/).forEach((raw, index) => {
    const line = index + 1;
    let body = raw.trim();
    if (!body || body.startsWith("#") || body.startsWith("//")) return;


    body = body.replace(/^--?H(?:eader)?\s+/i, "");
    body = unquote(body);

    body = body.replace(/,$/, "");
    if (!body) return;

    const at = splitAt(body);
    if (at < 0) {
      issues.push({
        line,
        text: raw,
        message: translate("host:m_e49b5cbb19f6"),
        fatal: true,
      });
      return;
    }

    const name = unquote(body.slice(0, at)).trim();
    const rest = unquote(body.slice(at + 1));

    if (!name) {
      issues.push({ line, text: raw, message: translate("host:m_435e0d3e2244"), fatal: true });
      return;
    }
    if (!NAME.test(name)) {
      issues.push({
        line,
        text: raw,
        message: translate("host:m_9901f515ac3d", { v0: name }),
        fatal: true,
      });
      return;
    }
    const first = seenAt.get(name);
    if (first !== undefined) {
      issues.push({
        line,
        text: raw,
        message: translate("host:m_5e585341b112", { v0: name, v1: first }),
        fatal: false,
      });
    }
    seenAt.set(name, line);
    value[name] = rest;
  });

  return { value, issues };
}


export function toKvText(value: Record<string, string>): string {
  return Object.entries(value)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
}






export function textIssues(value: Record<string, string>): KvIssue[] {
  return Object.entries(value)
    .filter(([, v]) => /[\r\n]/.test(v))
    .map(([k]) => ({
      line: 0,
      text: k,
      message: translate("host:m_d0035e5eabb7", { v0: k }),
      fatal: true,
    }));
}
