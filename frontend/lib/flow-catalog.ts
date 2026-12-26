import { translate } from "@/i18n/runtime";
import type { FlowNodeData } from "@/components/flow/flow-node";
import type { NodeDescription } from "./contracts.gen";
import { defaultConfig, type NodeKind } from "./flow-types";

export function createNodeData(
  kind: NodeKind,
  label: string,
  catalog: NodeDescription[] = [],
): FlowNodeData | undefined {
  const description = catalog.find((item) => item.kind === kind && item.latest);
  if (!description) return undefined;
  return {
    kind,
    label,
    version: description.version,
    config: structuredClone(
      description.version === "1"
        ? defaultConfig(kind, description.default_config)
        : description.default_config,
    ),
  };
}

export function canRetry(
  description: NodeDescription | undefined,
  config: Record<string, unknown>,
): boolean {
  return (
    description?.repeatable === "always" ||
    (description?.repeatable === "read_only_method" &&
      ["GET", "HEAD"].includes(String(config.method ?? "GET").toUpperCase()))
  );
}

export function parseNodeConfig(text: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(text);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error(translate("host:m_1348d2e998a6"));
  return parsed as Record<string, unknown>;
}
