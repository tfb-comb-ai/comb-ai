"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";
import { translateHostText } from "@/i18n/host-text";

import Link from "next/link";
import { useState } from "react";
import { ChevronRight } from "lucide-react";
import type { Node } from "@xyflow/react";

import type { FlowNodeData } from "@/components/flow/flow-node";
import { NodeHelp } from "@/components/flow/node-help";
import { Badge } from "@/components/ui/badge";
import {
  nodeGroupLabel,
  NODE_GROUPS,
  NODE_ICONS,
  NODE_META,
  NODE_OWNER,
  nodesInGroup,
  type NodeGroup,
  type NodeKind,
} from "@/lib/flow-types";





const ALL_GROUPS: NodeGroup[] = ["边界", ...NODE_GROUPS];




function previewNode(kind: NodeKind): Node<FlowNodeData> {
  return {
    id: "preview",
    type: "step",
    position: { x: 0, y: 0 },
    data: { kind, label: NODE_META[kind].label, config: {} },
  };
}



const HOSTS: Partial<Record<NodeKind, { hint: string; href?: string }>> = {
  tool: {
    get hint() {
      return translate("host:m_c6806f513b58");
    },
  },

  script: {
    get hint() {
      return translate("common:codeRepo.workflow.scriptHost");
    },
    href: "/code",
  },
};









export function NodeCatalogSection() {
  const { locale: uiLocale } = useLocale();

  const [previewKind, setPreviewKind] = useState<NodeKind | null>(null);

  return (
    <section className="shrink-0 space-y-3 rounded-lg border p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium">{translate("host:m_864e0f9745f5")}</h2>
        <span className="text-muted-foreground text-xs">{translateHostText(NODE_OWNER)}</span>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {ALL_GROUPS.map((group) => (
          <div key={nodeGroupLabel(group)} className="space-y-1.5">
            <h3 className="text-muted-foreground text-xs font-medium">{group}</h3>
            {nodesInGroup(group).map((kind) => {
              const meta = NODE_META[kind];
              const Icon = NODE_ICONS[kind];
              const host = HOSTS[kind];
              return (




                <div
                  key={kind}
                  className="hover:bg-accent/60 rounded-md border border-transparent px-2 py-1.5 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => setPreviewKind(kind)}
                    className="flex w-full flex-col gap-0.5 text-left"
                  >
                    <div className="flex items-center gap-1.5">
                      <Icon className="text-muted-foreground size-3.5 shrink-0" />
                      <span className="truncate text-xs font-medium">
                        {localizedRecordField(meta, "label", uiLocale)}
                      </span>
                      <Badge variant="secondary" className="ml-auto shrink-0 text-[10px]">
                        {" "}
                        {translate("host:m_a636c217c6a7")}{" "}
                      </Badge>
                    </div>
                    <p className="text-muted-foreground line-clamp-1 text-[11px]">{meta.hint}</p>
                  </button>
                  {host ? (
                    <p className="text-foreground/70 mt-0.5 flex items-center gap-1 text-[11px]">
                      <ChevronRight className="size-3 shrink-0" />
                      <span className="min-w-0 flex-1">{host.hint}</span>
                      {host.href ? (
                        <Link
                          href={host.href}
                          className="text-primary shrink-0 underline-offset-2 hover:underline"
                        >
                          {" "}
                          {translate("host:m_2984470cb503")}{" "}
                        </Link>
                      ) : null}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        ))}
      </div>

      <NodeHelp
        node={previewKind ? previewNode(previewKind) : null}
        tab="help"
        onOpenChange={(open) => {
          if (!open) setPreviewKind(null);
        }}
        step={undefined}
        cached={false}
      />
    </section>
  );
}
