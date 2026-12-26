"use client";

import { toast } from "sonner";

import { useAssistantActions } from "@/components/assistant/assistant-context";
import { Button } from "@/components/ui/button";
import { redoMessage } from "@/lib/assistant/run-status";
import { t } from "@/lib/assistant/text";
import { cn } from "@/lib/utils";





export function ModelGoneNotice({
  title,
  used,
  sendText: given,
  className,
}: {

  title: string;

  used: { model_id: string; view: string }[];

  sendText?: (text: string) => boolean;
  className?: string;
}) {
  const { sendText: inChat } = useAssistantActions();
  const sendText = given ?? inChat;
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)} data-slot="model-gone">
      <span className="min-w-0 flex-1">{t.modelGone()}</span>
      {sendText ? (
        <Button
          type="button"
          size="xs"
          variant="outline"
          data-action="redo-model"
          onClick={() => {
            if (!sendText(redoMessage(title, used))) toast.error(t.stillGenerating());
          }}
        >
          {t.redoModel()}
        </Button>
      ) : null}
    </div>
  );
}
