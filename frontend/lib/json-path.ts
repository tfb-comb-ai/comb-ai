import { translate } from "@/i18n/runtime";

















export interface PathProblem {

  level: "error" | "warn";
  message: string;
}

export function checkPath(path: string): PathProblem[] {
  const out: PathProblem[] = [];
  if (!path) return out;

  if (path !== path.trim()) {
    out.push({ level: "warn", message: translate("host:m_3380bb3468f0") });
  }
  const body = path.trim();
  if (!body) {
    out.push({ level: "error", message: translate("host:m_af92b7689a04") });
    return out;
  }

  if (body.includes("{{")) {
    out.push({
      level: "error",
      message: translate("host:m_159878ab00cf"),
    });
  }
  if (body.includes("[*]")) {
    out.push({
      level: "error",
      message: translate("host:m_40486c7fb024"),
    });
  }
  if (/\[\s*-?\d*\s*:/.test(body)) {
    out.push({ level: "error", message: translate("host:m_e82150a5056f") });
  }
  if (/\[\s*-?\d+\s*,/.test(body)) {
    out.push({ level: "error", message: translate("host:m_a6640f302b0c") });
  }
  if (body.includes("[?")) {
    out.push({ level: "error", message: translate("host:m_b7f564190c37") });
  }
  if (body.includes("..")) {
    out.push({ level: "warn", message: translate("host:m_e16c1c8e2722") });
  }
  if (/(^|[.\]])\*($|[.[])/.test(body)) {
    out.push({ level: "warn", message: translate("host:m_c88bbefe89df") });
  }
  if (/\.length$/.test(body)) {
    out.push({ level: "warn", message: translate("host:m_72b25b77f1a1") });
  }
  if (!body.startsWith("$")) {
    out.push({ level: "warn", message: translate("host:m_1fbe422c7ee3") + body });
  }

  return out;
}
