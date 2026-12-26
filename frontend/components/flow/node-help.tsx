"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";
import { translateHostText } from "@/i18n/host-text";

import type { Node } from "@xyflow/react";

import { Emphasis } from "@/components/flow/emphasis";
import type { FlowNodeData } from "@/components/flow/flow-node";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type { StepResult } from "@/lib/contracts.gen";
import { NODE_ICONS, NODE_META, NODE_OWNER } from "@/lib/flow-types";

interface Props {
  node: Node<FlowNodeData> | null;

  tab: "help" | "info";
  onOpenChange: (open: boolean) => void;
  step: StepResult | undefined;
  cached: boolean;
}


export function NodeHelp({ node, tab, onOpenChange, step, cached }: Props) {
  const { locale: uiLocale } = useLocale();

  if (!node) return null;
  const meta = NODE_META[node.data.kind];
  const Icon = NODE_ICONS[node.data.kind];

  return (
    <Sheet open onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-hidden sm:max-w-md">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <Icon className="text-muted-foreground size-4" />
            {tab === "help" ? meta.label : node.data.label}
          </SheetTitle>
          <SheetDescription>
            {tab === "help" ? meta.hint : translate("host:m_461d53aab65f")}
          </SheetDescription>
        </SheetHeader>

        <ScrollArea className="min-h-0 w-full flex-1">
          {tab === "help" ? (
            <div className="space-y-4 px-4 pb-8 text-sm">
              <section>
                <h3 className="mb-1 font-medium">{translate("host:m_7bddfe7b8e5a")}</h3>
                <p className="text-muted-foreground leading-relaxed">
                  <Emphasis text={meta.doc.when} />
                </p>
              </section>
              <section>
                <h3 className="mb-1 font-medium">{translate("host:m_c114cd9fc960")}</h3>
                <ul className="text-muted-foreground space-y-1.5 leading-relaxed">
                  {meta.doc.how.map((line) => (
                    <li key={line} className="flex gap-2">
                      <span className="text-muted-foreground/50 shrink-0">·</span>
                      <span>
                        <Emphasis text={line} />
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
              {meta.doc.caveat ? (
                <section className="bg-muted/40 rounded-sm border p-3">
                  <h3 className="mb-1 font-medium">{translate("host:m_4ffef8f3113a")}</h3>
                  <p className="text-muted-foreground leading-relaxed">
                    <Emphasis text={meta.doc.caveat} />
                  </p>
                </section>
              ) : null}
            </div>
          ) : (
            <div className="space-y-4 px-4 pb-8 text-sm">
              <dl className="space-y-2">
                <Row
                  label={translate("host:m_0b3c2d03a0ba")}
                  value={<span className="figure text-xs">{node.id}</span>}
                />
                <Row
                  label={translate("host:m_ba40014ff496")}
                  value={`${meta.label}（${node.data.kind}）`}
                />
                <Row label={translate("host:m_399ee6934772")} value={meta.group} />
                <Row
                  label={translate("host:m_a5fa8721b73d")}
                  value={
                    <Badge variant="secondary" className="rounded-sm text-[10px]">
                      {`v${node.data.version || "1"}`}
                    </Badge>
                  }
                />
                <Row
                  label={translate("host:m_a488e93d69cc")}
                  value={translateHostText(NODE_OWNER)}
                />
                <Row
                  label={translate("host:m_65323b823148")}
                  value={
                    node.data.retry?.attempts
                      ? translate("host:m_51c90c1a84c5", {
                          v0: node.data.retry.attempts,
                          v1: node.data.retry.interval_seconds ?? 2,
                        })
                      : translate("host:m_4e89cef21281")
                  }
                />
                <Row
                  label={translate("host:m_663f74e18f24")}
                  value={
                    cached ? translate("host:m_18a19cdc310f") : translate("host:m_f127804b9227")
                  }
                />
              </dl>

              <section>
                <h3 className="mb-1 font-medium">{translate("host:m_7bf63ab83622")}</h3>
                {step ? (
                  <dl className="space-y-2">
                    <Row label={translate("host:m_bb7ef73495dd")} value={step.status} />
                    <Row
                      label={translate("host:m_4c97f9db086d")}
                      value={
                        step.row_count == null
                          ? translate("host:m_784334172e2d")
                          : translate("host:m_df4fb2cfbf79", { v0: step.row_count })
                      }
                    />
                    <Row
                      label={translate("host:m_e77e3d58b0dc")}
                      value={`${step.duration_ms} ms`}
                    />
                    {step.note ? (
                      <Row label={translate("host:m_daede9881787")} value={step.note} />
                    ) : null}
                    {step.error ? (
                      <Row
                        label={translate("host:m_0bc1fb72ae1b")}
                        value={
                          <span className="text-destructive figure text-xs">{step.error}</span>
                        }
                      />
                    ) : null}
                  </dl>
                ) : (
                  <p className="text-muted-foreground">{translate("host:m_b8b50a026904")}</p>
                )}
              </section>

              <section>
                <h3 className="mb-1 font-medium">{translate("host:m_283a7f514f66")}</h3>

                <pre className="bg-muted/40 figure max-w-full rounded-sm border p-2 text-[11px] break-all whitespace-pre-wrap">
                  {JSON.stringify(node.data.config, null, 2)}
                </pre>
              </section>
            </div>
          )}
        </ScrollArea>
      </SheetContent>
    </Sheet>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  const { locale: uiLocale } = useLocale();

  return (
    <div className="flex gap-3">
      <dt className="text-muted-foreground w-24 shrink-0 text-xs">{label}</dt>
      <dd className="min-w-0 flex-1 text-xs break-words">{value}</dd>
    </div>
  );
}
