"use client";
import { useSpaceCard } from "@/components/space-provider";
import { UserRef } from "@/components/user-ref";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { Copy } from "@/components/icons/animated";
import { toast } from "sonner";

import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import type { RunRecord } from "@/lib/contracts.gen";
import { formatInstant } from "@/lib/format";
import { useRunDetail } from "@/lib/hooks";

const TRIGGER_LABEL: Record<string, string> = {
  get manual() {
    return translate("host:m_962f41ef825b");
  },
  get schedule() {
    return translate("host:m_6a2b5eb8d433");
  },
  get api() {
    return translate("host:m_c80d519245a7");
  },
};

async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(translate("host:m_a1e51d31374d"));
  } catch {
    toast.error(translate("host:m_e2709a3a8d23"));
  }
}

function RunDetails({
  record,
  loading,
  error,
  spaceId,
}: {
  record?: RunRecord;
  loading: boolean;
  error?: Error | null;
  spaceId?: string | null;
}) {
  const { locale: uiLocale } = useLocale();
  const card = useSpaceCard(spaceId);

  if (loading) return <Skeleton className="h-32 w-full" />;
  if (error)
    return (
      <p className="text-destructive text-xs">
        {translate("host:m_12e206ee94c0")}
        {error.message}
      </p>
    );
  if (!record) return null;
  const variables = record.inputs?.variables ?? {};
  const secrets = record.inputs?.secrets ?? {};
  const scheduled = record.trigger_type === "schedule";
  return (
    <div className="min-w-0 space-y-2 whitespace-normal">
      <dl className="grid min-w-0 grid-cols-2 gap-x-4 gap-y-3 rounded-sm border p-3 text-xs">
        <div className="min-w-0">
          <dt className="text-muted-foreground">{translate("host:m_eeaabdf69ce2")}</dt>
          <dd className="mt-1 break-all">
            {scheduled ? (
              translate("host:m_de791824b9bc")
            ) : record.actor_id ? (
              <UserRef id={record.actor_id} name={record.actor_name} {...card} />
            ) : (
              record.actor_name || translate("host:m_4d8c1c5b4283")
            )}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted-foreground">{translate("host:m_a00a4214aad8")}</dt>
          <dd className="figure mt-1 break-all">
            {record.request_ip ||
              (scheduled ? translate("host:m_e70fdcba4723") : translate("host:m_7450cc5b16e2"))}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{translate("host:m_3c7b79b73494")}</dt>
          <dd className="mt-1">{TRIGGER_LABEL[record.trigger_type] ?? record.trigger_type}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{translate("host:m_fc73cd6165b7")}</dt>
          <dd className="figure mt-1">
            {record.version === 0 ? translate("host:m_2a2fd29bd27a") : `v${record.version}`}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{translate("host:m_6a9906c79f26")}</dt>
          <dd className="mt-1">{formatInstant(record.started_at)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{translate("host:m_f50276449943")}</dt>
          <dd className="mt-1">{record.finished_at ? formatInstant(record.finished_at) : "—"}</dd>
        </div>
        {record.request_user_agent && (
          <div className="col-span-2 min-w-0">
            <dt className="text-muted-foreground">{translate("host:m_9eaa7c75337a")}</dt>
            <dd className="figure mt-1 break-all">{record.request_user_agent}</dd>
            <dd className="text-muted-foreground mt-1 text-[11px]">
              {" "}
              {translate("host:m_c155b49ed40c")}{" "}
            </dd>
          </div>
        )}
        <div className="col-span-2">
          <dt className="sr-only">{translate("host:m_c74ee9dfaa57")}</dt>
          <dd className="text-muted-foreground text-[11px]">
            {" "}
            {translate("host:m_ab963711d8a3")}{" "}
          </dd>
        </div>
      </dl>
      {(Object.keys(variables).length > 0 || Object.keys(secrets).length > 0) && (
        <div className="min-w-0 overflow-hidden rounded-sm border p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-muted-foreground text-xs">{translate("host:m_b944de47f874")}</p>
            <Button
              variant="ghost"
              size="sm"
              className="h-6 shrink-0 text-xs"
              onClick={() => void copyText(JSON.stringify(record.inputs, null, 2))}
            >
              <Copy className="size-3" /> {translate("host:m_e66db67f9f6e")}{" "}
            </Button>
          </div>
          {Object.entries(variables).map(([name, value]) => (
            <p
              key={name}
              className="figure text-muted-foreground truncate py-0.5 text-xs"
              title={name}
            >
              {`{{var.${name}}}`}{" "}
              <span className="text-foreground">
                {value
                  ? `${value.slice(0, 240)}${value.length > 240 ? "…" : ""}`
                  : translate("host:m_fa8bc5e925f9")}
              </span>
            </p>
          ))}
          {Object.entries(secrets).map(([name, fingerprint]) => (
            <p
              key={name}
              className="figure text-muted-foreground truncate py-0.5 text-xs"
              title={name}
            >
              {`{{secret.${name}}}`} {translate("host:m_0d6a14a9ab25")} {fingerprint}
            </p>
          ))}
          <p className="text-muted-foreground pt-2 text-[11px]">
            {translate("host:m_e32c1991c937")}
          </p>
        </div>
      )}
      {(record.nodes ?? []).map((node) => {
        const sample = (node.sample ?? []).length ? JSON.stringify(node.sample, null, 2) : null;
        const note = node.error ?? node.note ?? "";
        return (
          <div key={node.node_id} className="min-w-0 overflow-hidden rounded-sm border p-3">
            <div className="flex min-w-0 items-center gap-2">
              <StatusBadge status={node.status} />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">
                {localizedRecordField(node, "label", uiLocale)}
              </span>
              <span className="figure text-muted-foreground shrink-0 text-xs">
                {node.duration_ms} ms
              </span>
            </div>
            {note && (
              <div className="mt-1 flex min-w-0 items-start gap-2">
                <p
                  className={`[display:-webkit-box] min-w-0 flex-1 overflow-hidden text-xs break-all [-webkit-box-orient:vertical] [-webkit-line-clamp:2] ${node.error ? "text-destructive figure" : "text-muted-foreground"}`}
                >
                  {note.slice(0, 400)}
                  {note.length > 400 ? "…" : ""}
                </p>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-6 shrink-0"
                  aria-label={translate("host:m_d8d41e177577", { v0: node.label })}
                  onClick={() => void copyText(note)}
                >
                  <Copy className="size-3" />
                </Button>
              </div>
            )}
            {sample && (
              <div className="bg-muted/40 relative mt-2 min-w-0 rounded-sm">
                <pre className="figure min-w-0 p-2 pr-9 text-[11px] break-all whitespace-pre-wrap">
                  <code>{sample}</code>
                </pre>
                <Button
                  variant="secondary"
                  size="icon"
                  className="absolute top-1 right-1 size-6"
                  aria-label={translate("host:m_09186b1a9c43", { v0: node.label })}
                  onClick={() => void copyText(sample)}
                >
                  <Copy className="size-3" />
                </Button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function RunDetailSheet({
  runId,
  onClose,
  spaceId,
}: {
  runId: string | null;
  onClose: () => void;

  spaceId?: string | null;
}) {
  const { locale: uiLocale } = useLocale();

  const detail = useRunDetail(runId, true);
  return (
    <Sheet open={runId !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="w-full min-w-0 overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>{translate("host:m_fc224290be75")}</SheetTitle>
          <SheetDescription>{translate("host:m_539224685d93")}</SheetDescription>
        </SheetHeader>
        <div className="min-w-0 px-4 pb-6">
          <RunDetails
            record={detail.data}
            loading={detail.isLoading}
            error={detail.error}
            spaceId={spaceId}
          />
        </div>
      </SheetContent>
    </Sheet>
  );
}
