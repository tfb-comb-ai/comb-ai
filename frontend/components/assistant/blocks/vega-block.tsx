"use client";

import { RefreshCw } from "@/components/icons/animated";

import { useAssistantActions } from "@/components/assistant/assistant-context";
import { CodeView } from "@/components/assistant/blocks/code-view";
import { Button } from "@/components/ui/button";
import { redrawMessage } from "@/lib/assistant/block-messages";
import { t } from "@/lib/assistant/text";






export function VegaBlock({
  lang,
  code,
  incomplete,
}: {
  lang: string;
  code: string;
  incomplete: boolean;
}) {
  const { sendText } = useAssistantActions();
  return (
    <CodeView
      lang={lang}
      code={code}
      incomplete={incomplete}
      notice={incomplete ? t.generating() : t.unboundSpecNotice()}
      actions={
        sendText && !incomplete ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-1.5 text-xs"
            onClick={() => sendText(redrawMessage(code))}
          >
            <RefreshCw className="size-3.5" /> {t.redrawWithQuery()}
          </Button>
        ) : null
      }
    />
  );
}
