









import { NEXT_KEY } from "@/lib/safe-next";

export type SsoReturn =
  | { kind: "tokens"; access: string; refresh: string | null; linked: boolean }
  | { kind: "error"; message: string; flow: "login" | "link"; detail: string }
  | null;

export function readSsoReturn(hash: string): SsoReturn {
  const params = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  const access = params.get("access_token");
  if (access) {
    return {
      kind: "tokens",
      access,
      refresh: params.get("refresh_token"),
      linked: params.get("linked") === "1",
    };
  }
  const message = params.get("sso_error");
  if (message)
    return {
      kind: "error",
      message,
      flow: params.get("flow") === "link" ? "link" : "login",
      detail: params.get("sso_detail") ?? "",
    };
  return null;
}

type LinkStart = { redirect: string };






export async function startLink(
  providerId: string,
  deps: {
    post: (path: string) => Promise<LinkStart>;
    here: string;
    go: (url: string) => void;
  },
): Promise<void> {
  const { redirect } = await deps.post(`/auth/link/${encodeURIComponent(providerId)}`);

  if (!redirect.startsWith("/") || redirect.startsWith("//"))
    throw new Error("unexpected redirect");
  try {
    sessionStorage.setItem(NEXT_KEY, deps.here);
  } catch {

  }
  deps.go(redirect);
}
