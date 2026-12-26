"use client";

import { UserRef } from "@/components/user-ref";
import { ArrowLeft } from "lucide-react";
import { Download } from "@/components/icons/animated";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { Message } from "@/components/ai-elements/message";
import { ArtifactPane } from "@/components/assistant/artifact-pane";
import { AssistantProvider } from "@/components/assistant/assistant-context";
import { BranchSwitcher } from "@/components/assistant/message-actions";
import { MessageParts } from "@/components/assistant/message-parts";
import { SessionId } from "@/components/assistant-settings/session-id";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocale } from "@/i18n/provider";
import { fetchAdminExport, useAdminSession } from "@/lib/assistant/admin-hooks";
import { toDisplayMessages, type BranchMeta } from "@/lib/assistant/branches";
import { buildIndex } from "@/lib/assistant/charts";
import { t } from "@/lib/assistant/text";
import { costText } from "@/lib/assistant/usage";
import { uuid } from "@/lib/assistant/uuid";
import type { UiPart } from "@/lib/assistant/tool-groups";
import { saveToDownloadCenter } from "@/lib/download-center";





export function ReviewViewer({ sessionId, onBack }: { sessionId: string; onBack: () => void }) {
  const { locale: uiLocale } = useLocale();
  const [head, setHead] = useState<string | undefined>();
  const [artifactId, setArtifactId] = useState<string | null>(null);

  const [openKey] = useState(uuid);
  const detail = useAdminSession(sessionId, head, openKey);
  const messages = useMemo(() => toDisplayMessages(detail.data?.messages ?? []), [detail.data]);
  const index = useMemo(
    () => buildIndex(messages.map((m) => ({ role: m.role, parts: m.parts as UiPart[] }))),
    [messages],
  );
  const lastUser = messages.map((m) => m.role).lastIndexOf("user");

  const exportIt = async () => {
    try {
      await saveToDownloadCenter(
        await fetchAdminExport(sessionId),
        `${detail.data?.session.title || t.conversation()}.md`,
        "text/markdown;charset=utf-8",
      );
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <div className="space-y-3" data-slot="review-viewer">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft /> {t.backToList()}
        </Button>
        <h2 className="text-base font-medium">{detail.data?.session.title}</h2>
        {detail.data ? (
          <span className="text-muted-foreground text-sm">
            {t.userLabel()} <UserRef id={detail.data.owner_id} />
          </span>
        ) : null}
        <SessionId id={sessionId} />
        {detail.data?.hidden ? <Badge variant="secondary">{t.hiddenByUser()}</Badge> : null}
        <div className="flex-1" />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!detail.data}
          onClick={() => void exportIt()}
        >
          <Download /> {t.export()}
        </Button>
      </div>
      {detail.isPending ? <Skeleton className="h-40 w-full" /> : null}
      {detail.error ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{detail.error.message}</AlertDescription>
        </Alert>
      ) : null}
      <div className={artifactId ? "grid gap-3 lg:grid-cols-2" : ""}>
        <AssistantProvider index={index} openArtifact={setArtifactId}>
          <div className="space-y-4">
            {messages.map((message, at) => (
              <Message from={message.role} key={message.id}>
                <MessageParts
                  role={message.role}
                  parts={message.parts as UiPart[]}
                  streaming={false}
                  answered={at < lastUser}
                />
                {message.role === "assistant" ? <TurnInfo meta={message.metadata} /> : null}
                <BranchSwitcher
                  message={message}
                  disabled={detail.isFetching}
                  onSwitch={(id) => setHead(id)}
                />
              </Message>
            ))}
          </div>
        </AssistantProvider>
        {artifactId ? (
          <ArtifactPane
            admin
            sessionId={sessionId}
            artifactId={artifactId}
            onClose={() => setArtifactId(null)}
          />
        ) : null}
      </div>
    </div>
  );
}


function TurnInfo({ meta }: { meta: BranchMeta | undefined }) {
  const { locale: uiLocale } = useLocale();
  if (!meta?.model && !meta?.modelId && !meta?.usage) return null;
  const number = new Intl.NumberFormat(uiLocale);
  const cost = costText(meta.usage);
  const items = [
    meta.model,
    meta.modelId ? t.modelIdLine(meta.modelId) : null,
    meta.thinking ? t.thinkingOption(meta.thinking) : null,
    meta.usage
      ? t.usageLine(
          number.format(meta.usage.input_tokens ?? 0),
          number.format(meta.usage.output_tokens ?? 0),
        )
      : null,
    cost ? t.usageCost(cost) : null,
  ].filter(Boolean);
  return (
    <p className="text-muted-foreground text-xs" data-slot="turn-model">
      {items.join(" · ")}
    </p>
  );
}
