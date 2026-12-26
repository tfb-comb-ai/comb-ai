"use client";

import { useEffect, useMemo, useState } from "react";

import { Message } from "@/components/ai-elements/message";
import { ArtifactPane } from "@/components/assistant/artifact-pane";
import { AssistantProvider } from "@/components/assistant/assistant-context";
import { MessageParts } from "@/components/assistant/message-parts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocale } from "@/i18n/provider";
import { ApiError } from "@/lib/api";
import { toDisplayMessages } from "@/lib/assistant/branches";
import { buildIndex } from "@/lib/assistant/charts";
import { useShare } from "@/lib/assistant/hooks";
import { t } from "@/lib/assistant/text";
import type { UiPart } from "@/lib/assistant/tool-groups";






export function ShareViewer({ token }: { token: string }) {
  const { locale: uiLocale } = useLocale();
  const share = useShare(token);
  const view = share.data;
  const messages = useMemo(() => toDisplayMessages(view?.messages ?? []), [view]);
  const index = useMemo(
    () => buildIndex(messages.map((m) => ({ role: m.role, parts: m.parts as UiPart[] }))),
    [messages],
  );
  const [artifactId, setArtifactId] = useState<string | null>(null);

  const sharedArtifact = view?.artifact?.id ?? null;
  useEffect(() => {
    if (sharedArtifact) setArtifactId(sharedArtifact);
  }, [sharedArtifact]);

  if (share.isPending)
    return <Skeleton className="h-40 w-full" role="status" data-slot="share-loading" />;
  if (share.error || !view) {
    const gone = share.error instanceof ApiError && share.error.status === 404;
    return (
      <Alert variant="destructive" role="alert" data-slot="share-gone">
        <AlertDescription>
          {gone ? t.sharedGone() : (share.error?.message ?? t.sharedGone())}
        </AlertDescription>
      </Alert>
    );
  }
  const lastUser = messages.map((m) => m.role).lastIndexOf("user");
  const written = view.text_written_at
    ? new Date(view.text_written_at).toLocaleString(uiLocale)
    : null;

  return (
    <div className="space-y-3" data-slot="share-viewer" data-show-text={String(view.show_text)}>
      <header className="space-y-1">
        <h1 className="text-lg font-semibold">
          {view.title ||
            (view.kind === "artifact" ? t.shareKindArtifact() : t.shareKindConversation())}
        </h1>
        <p className="text-muted-foreground text-sm" data-slot="share-banner">
          <Badge variant="secondary" className="mr-2">
            {view.kind === "artifact" ? t.shareKindArtifact() : t.shareKindConversation()}
          </Badge>
          {

            view.author_name
              ? t.sharedBanner(view.author_name, new Date(view.created_at).toLocaleString(uiLocale))
              : t.sharedBannerAnonymous(new Date(view.created_at).toLocaleString(uiLocale))
          }
        </p>
        {view.show_text ? (
          written ? (
            <p className="text-muted-foreground text-xs" data-slot="share-written-at">
              {t.sharedTextWrittenAt(written)}
            </p>
          ) : null
        ) : (
          <Alert data-slot="share-no-text">
            <AlertDescription>{t.sharedNoText()}</AlertDescription>
          </Alert>
        )}
      </header>

      <AssistantProvider index={index} openArtifact={setArtifactId}>
        <div className={artifactId ? "grid gap-3 lg:grid-cols-2" : ""}>
          <div className="space-y-4">
            {messages.map((message, at) => (
              <Message from={message.role} key={message.id}>
                <MessageParts
                  role={message.role}
                  parts={message.parts as UiPart[]}
                  streaming={false}
                  answered={at < lastUser}
                />
              </Message>
            ))}
          </div>
          {artifactId ? (
            <ArtifactPane
              sessionId={null}
              artifactId={artifactId}
              share={token}
              onClose={() => setArtifactId(null)}
            />
          ) : null}
        </div>
      </AssistantProvider>
    </div>
  );
}
