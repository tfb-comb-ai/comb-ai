




import { extensionOf } from "./formats";

export type BaseTier = "web" | "standard";

const KEY = "shuzi.office.tier.v1";


export function readTier(): BaseTier {
  try {
    return localStorage.getItem(KEY) === "standard" ? "standard" : "web";
  } catch {
    return "web";
  }
}

export function writeTier(tier: BaseTier): void {
  try {
    localStorage.setItem(KEY, tier);
  } catch {

  }
}


export function webOpens(name: string): boolean {
  const ext = extensionOf(name);
  return ext === "xlsx" || ext === "docx" || ext === "pptx";
}


export function effectiveTier(pref: BaseTier, name: string): BaseTier {
  return webOpens(name) ? pref : "standard";
}
