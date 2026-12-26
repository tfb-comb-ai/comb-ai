



import type { PageStatus } from "@/lib/data-app";
import { fingerprint } from "@/lib/assistant/proposal-view";

export type ComponentProp = {
  name: string;
  type: string;
  required?: boolean;
  default?: unknown;
  enum?: string[];
  description?: string;
};
export type ComponentDraft = {
  key: string;
  name: string;
  description: string;
  props: ComponentProp[];
  libs: string[];
  runtime: string;
  css: string;
  example: string;
};
export type ComponentProposal = { summary: string; component: ComponentDraft };

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);


function loose(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

const str = (value: unknown): value is string => typeof value === "string";

export function componentProposalOf(input: unknown): ComponentProposal | null {
  const value = loose(input);
  if (!isObject(value) || !str(value.summary)) return null;
  const c = loose(value.component);
  if (!isObject(c)) return null;
  if (![c.key, c.name, c.description, c.runtime, c.example].every(str)) return null;
  if (!Array.isArray(c.props) || !c.props.every((p) => isObject(p) && str(p.name) && str(p.type)))
    return null;
  const libs = Array.isArray(c.libs) ? c.libs.filter(str) : [];
  return {
    summary: value.summary,
    component: {
      key: c.key as string,
      name: c.name as string,
      description: c.description as string,
      props: c.props as ComponentProp[],
      libs,
      runtime: c.runtime as string,
      css: str(c.css) ? c.css : "",
      example: c.example as string,
    },
  };
}


export const componentProposalKey = (callId: string, proposal: ComponentProposal): string =>
  `${callId}:${fingerprint(JSON.stringify([proposal.summary, proposal.component]))}`;

export type PreviewVerdict =
  | { ready: true; reason: "ready" }
  | { ready: false; reason: "waiting" | "loading" | "empty" | "none" }
  | { ready: false; reason: "error"; message: string };





export function previewVerdict(status: PageStatus | null, key: string): PreviewVerdict {
  if (!status) return { ready: false, reason: "waiting" };
  const cards = status.cards.filter((card) => card.component === key);
  if (!cards.length) return { ready: false, reason: "none" };
  const broken = cards.find((card) => card.state === "error");
  if (broken) return { ready: false, reason: "error", message: broken.message };
  if (cards.some((card) => card.state === "loading")) return { ready: false, reason: "loading" };
  if (cards.some((card) => card.state === "empty")) return { ready: false, reason: "empty" };
  return { ready: true, reason: "ready" };
}
