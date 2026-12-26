



export const NEXT_KEY = "shuzi.login.next";

export function safeNext(raw: string | null | undefined): string | null {
  if (!raw || raw.length > 2000) return null;

  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return null;
  if ([...raw].some((ch) => ch.charCodeAt(0) < 0x20 || ch === "\\")) return null;
  const path = raw.split(/[?#]/, 1)[0];
  if (path === "/login" || path.startsWith("/login/")) return null;
  return raw;
}


export function loginUrl(current: string): string {
  const next = safeNext(current);
  return !next || next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`;
}
