"use client";

import type { ToolUIPart } from "ai";
import { BrainIcon, ChevronDown } from "lucide-react";
import {
  Fragment,
  memo,
  useContext,
  useEffect,
  useMemo,
  type ComponentProps,
  type ReactNode,
} from "react";

import { MessageContent, MessageResponse } from "@/components/ai-elements/message";
import { ThinkingLoader } from "@/components/affect/thinking-loader";
import { ToolCallCard, type ToolCallStatus } from "@/components/affect/tool-call-card";
import { AskCard } from "@/components/assistant/ask-card";
import { AssistantCode } from "@/components/assistant/code-block";
import { ArtifactCard } from "@/components/assistant/artifact-card";
import { MessageAttachments } from "@/components/assistant/attachments";
import { ConvertTableBars } from "@/components/assistant/convert-table";
import { ComponentCard } from "@/components/assistant/component-card";
import { DeckCard } from "@/components/assistant/deck-card";
import { MemoryCard } from "@/components/assistant/memory-card";
import { OfficeCard } from "@/components/assistant/office-card";
import { MentionEnvContext, MentionTag, type MentionEnv } from "@/components/assistant/mention-tag";
import { ProposalCard } from "@/components/assistant/proposal-card";
import { CarriedCard } from "@/components/assistant/carried-card";
import { ReceiptLine } from "@/components/assistant/receipt-line";
import { ChartCard } from "@/components/assistant/chart-card";
import { QueryTableCard } from "@/components/assistant/query-table-card";
import { TodoCard } from "@/components/assistant/todo-card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { unreadable } from "@/lib/assistant/attachments/input";
import { attachmentsOf, type AttachmentRef } from "@/lib/assistant/attachments/refs";
import { useAssistantActions, useAssistantIndex } from "@/components/assistant/assistant-context";
import { isQueryPart, queryRequestOf } from "@/lib/assistant/charts";
import { useArtifacts } from "@/lib/assistant/hooks";
import { hideInternalIds } from "@/lib/assistant/internal-ids";
import { componentProposalOf } from "@/lib/assistant/component-proposal";
import { memoryProposalOf } from "@/lib/assistant/memory-proposal";
import { officeProposalOf } from "@/lib/office/ai/ops";
import { fileIdsIn, hasMentions, parseMarked } from "@/lib/assistant/mentions";
import { carriedOf } from "@/lib/assistant/carried";
import { deckResultOf } from "@/lib/assistant/deck-card";
import { isConfirmed, isLastCall } from "@/lib/assistant/proposal-view";
import { parseReceipt } from "@/lib/assistant/receipt";
import { t } from "@/lib/assistant/text";
import {
  collapseToolErrors,
  joinContinuations,
  foldProcess,
  processStats,
  latestTodos,
  withoutTodos,
  type UiPart,
} from "@/lib/assistant/tool-groups";
import { prefetchInlineChart } from "@/lightdash/adapter";

const CHART_PART = "tool-make_chart";
const ASK_PART = "tool-ask_user";
const PROPOSE_PART = "tool-propose_edit";
const MEMORY_PART = "tool-propose_memory";
const COMPONENT_PART = "tool-propose_component";
const OFFICE_PART = "tool-office_propose";
const DECK_PART = "tool-deck_create";





const MARKDOWN_COMPONENTS: ComponentProps<typeof MessageResponse>["components"] = {
  code: AssistantCode,
  img: ({ alt }) => <span className="text-muted-foreground">[{alt || t.image()}]</span>,
};

const MARKDOWN_CONTROLS: ComponentProps<typeof MessageResponse>["controls"] = {
  table: { copy: true, download: false, fullscreen: true },
  code: false,
  mermaid: false,
  image: false,
};

const toolName = (part: UiPart) => part.type.replace(/^tool-/, "");
const asTool = (part: UiPart) => part as unknown as ToolUIPart;

const statusOf = (part: UiPart): ToolCallStatus => {
  const state = asTool(part).state;
  if (state === "output-denied") return "denied";
  return state === "output-error" ? "error" : state === "output-available" ? "success" : "running";
};






const TIMING = new Map<string, { start: number; end?: number }>();
function toolTiming(id: string, running: boolean) {
  let rec = TIMING.get(id);
  if (!rec && running) TIMING.set(id, (rec = { start: Date.now() }));
  if (rec && !running && rec.end === undefined) rec.end = Date.now();
  return {
    startedAt: rec?.start,
    duration: rec?.end !== undefined ? rec.end - rec.start : undefined,
  };
}


function toolSummary(input: unknown): string | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
  const values = Object.values(input)
    .filter((v) => typeof v === "string" || typeof v === "number")
    .map(String)
    .filter((v) => v && v.length <= 60);
  return values.slice(0, 2).join(" · ") || undefined;
}





function ToolRow({ part }: { part: UiPart }) {
  const tool = asTool(part);
  const status = statusOf(part);
  const showOutput = !isQueryPart(part) && tool.state === "output-available";
  const { startedAt, duration } = toolTiming(String(part.toolCallId), status === "running");
  return (
    <ToolCallCard
      name={t.toolTitle(toolName(part))}
      summary={toolSummary(tool.input)}
      status={status}
      args={tool.input}
      result={showOutput ? tool.output : undefined}
      error={tool.errorText}
      startedAt={startedAt}
      duration={duration}
    />
  );
}


function activeLabel(parts: UiPart[]) {
  const running = parts
    .filter((p) => p.type.startsWith("tool-") && statusOf(p) === "running")
    .pop();
  return running
    ? translate("host:m_04dfc19fa3d8", { v0: t.toolTitle(toolName(running)) })
    : t.thinking();
}







function ProcessFold({ parts, active }: { parts: UiPart[]; active: boolean }) {
  const { steps, queries } = processStats(parts);
  return (
    <Collapsible className="not-prose w-full rounded-md border" data-slot="process-fold">
      <CollapsibleTrigger className="text-muted-foreground hover:text-foreground flex w-full items-center gap-2 px-3 py-2 text-sm transition-colors">
        <BrainIcon className="size-4 shrink-0" />
        {active ? (
          <ThinkingLoader variant="plain" size="sm" phases={[activeLabel(parts)]} />
        ) : (
          <span>{steps ? t.workProcess() : t.thoughtProcess()}</span>
        )}
        {steps ? (
          <span className="truncate text-xs">
            {queries ? ` · ${t.processQueries(queries)}` : ""} · {t.processSteps(steps)}
          </span>
        ) : null}
        <ChevronDown className="ml-auto size-4 shrink-0" />
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-3 px-3 pb-3">
        {parts.map((part, index) => {
          if (part.type.startsWith("tool-")) {
            const request =
              isQueryPart(part) && asTool(part).state === "output-available"
                ? queryRequestOf(part)
                : null;
            return (
              <div key={String(part.toolCallId)} className="space-y-2">
                <ToolRow part={part} />
                {request ? (
                  <QueryTableCard queryId={String(part.toolCallId)} request={request} />
                ) : null}
              </div>
            );
          }
          return (
            <div
              key={`${part.type}-${index}`}
              className="text-muted-foreground text-sm"
              data-slot={part.type === "reasoning" ? "process-reasoning" : "process-narration"}
            >
              <MessageResponse isAnimating={false}>{String(part.text ?? "")}</MessageResponse>
            </div>
          );
        })}
      </CollapsibleContent>
    </Collapsible>
  );
}






function UserMentions({ files, children }: { files: AttachmentRef[]; children: ReactNode }) {
  const parent = useContext(MentionEnvContext);
  const env = useMemo<MentionEnv>(
    () => ({
      ...parent,
      info: (m) => {
        if (m.kind !== "file") return parent.info?.(m);
        const file = files.find((f) => f.id === m.id);
        return file ? { size: file.size, unreadable: unreadable(file) } : undefined;
      },
    }),
    [parent, files],
  );
  return <MentionEnvContext.Provider value={env}>{children}</MentionEnvContext.Provider>;
}

export const MessageParts = memo(function MessageParts({
  role,
  parts,
  streaming,
  answered = false,
  messageId,
}: {
  role: "user" | "assistant" | "system";
  parts: UiPart[];
  streaming: boolean;

  messageId?: string;

  answered?: boolean;
}) {
  const { locale: uiLocale } = useLocale();

  const assistantIndex = useAssistantIndex();
  const { sessionId } = useAssistantActions();
  const listed = useArtifacts(role === "assistant" ? (sessionId ?? null) : null).data;
  const names = useMemo(() => {
    const map = new Map(assistantIndex.artifacts);
    for (const item of listed ?? []) map.set(item.id, item.title);
    return map;
  }, [assistantIndex.artifacts, listed]);

  const hasQuery = parts.some((p) => isQueryPart(p) && asTool(p).state === "output-available");
  useEffect(() => {
    if (hasQuery) prefetchInlineChart();
  }, [hasQuery]);

  if (role === "user") {
    const text = parts.map((p) => (p.type === "text" ? String(p.text ?? "") : "")).join("");
    const receipt = parseReceipt(text);

    if (receipt) return <ReceiptLine receipt={receipt} />;

    const carried = carriedOf(text);
    if (carried) return <CarriedCard carried={carried} />;


    const inline = new Set(fileIdsIn(text));
    const all = attachmentsOf(parts);
    const files = all.filter((f) => !f.id || !inline.has(f.id) || f.kind === "image");
    const body = text ? (
      <MessageContent data-slot="user-text">
        <UserMentions files={all}>
          {hasMentions(text) ? (
            <span className="whitespace-pre-wrap">
              {parseMarked(text).map((segment, index) =>
                segment.type === "text" ? (
                  <Fragment key={index}>{segment.text}</Fragment>
                ) : (
                  <MentionTag key={index} mention={segment.mention} />
                ),
              )}
            </span>
          ) : (
            text
          )}
        </UserMentions>
      </MessageContent>
    ) : null;

    const convert = <ConvertTableBars items={all} />;
    if (!files.length)
      return (
        <>
          {body}
          {convert}
        </>
      );
    return (
      <>
        <MessageAttachments items={files} />
        {body}
        {convert}
      </>
    );
  }

  const joined = collapseToolErrors(joinContinuations(parts));
  const todos = latestTodos(joined);
  const displayParts = withoutTodos(joined);

  const folded = foldProcess(displayParts, streaming);

  return (
    <MessageContent className="w-full max-w-none gap-3">
      {todos?.length ? <TodoCard items={todos} /> : null}
      {folded.map((group, index) => {
        if (group.kind === "process") {
          return (
            <ProcessFold
              key={`process-${index}`}
              parts={group.parts}
              active={streaming && index === folded.length - 1}
            />
          );
        }
        const part = group.part;
        if (part.type === "text") {
          return (
            <MessageResponse
              key={`text-${index}`}
              components={MARKDOWN_COMPONENTS}
              controls={MARKDOWN_CONTROLS}
              translations={{
                copyTable: t.copy(),
                viewFullscreen: t.fullscreen(),
                exitFullscreen: t.close(),
              }}
              isAnimating={streaming}
            >
              {hideInternalIds(String(part.text ?? ""), names, assistantIndex.queries.keys())}
            </MessageResponse>
          );
        }
        if (part.type === "tool-write_artifact" || part.type === "tool-edit_artifact") {
          return <ArtifactCard key={String(part.toolCallId)} part={part} />;
        }
        if (part.type === ASK_PART) {
          return <AskCard key={String(part.toolCallId)} part={part} answered={answered} />;
        }

        if (part.type === PROPOSE_PART && part.state !== "output-error") {
          return (
            <ProposalCard
              key={String(part.toolCallId)}
              part={part}
              answered={answered}
              confirmed={isConfirmed(parts, part)}
            />
          );
        }
        if (
          part.type === MEMORY_PART &&
          part.state !== "output-error" &&
          memoryProposalOf(part.input) &&
          messageId
        ) {
          return (
            <MemoryCard
              key={String(part.toolCallId)}
              part={part}
              answered={answered}
              confirmed={isConfirmed(parts, part)}
              messageId={messageId}
            />
          );
        }
        if (
          part.type === COMPONENT_PART &&
          part.state !== "output-error" &&
          componentProposalOf(part.input) &&
          messageId
        ) {
          return (
            <ComponentCard
              key={String(part.toolCallId)}
              part={part}
              answered={answered}
              confirmed={isConfirmed(parts, part)}
              messageId={messageId}
            />
          );
        }
        if (
          part.type === OFFICE_PART &&
          part.state === "output-available" &&
          officeProposalOf(part.input, part.output) &&
          messageId
        ) {
          return (
            <OfficeCard
              key={String(part.toolCallId)}
              part={part}
              answered={answered}
              confirmed={isConfirmed(parts, part)}
              lastCall={isLastCall(parts, part)}
              messageId={messageId}
            />
          );
        }
        if (part.type === CHART_PART) {
          return <ChartCard key={String(part.toolCallId)} part={part} />;
        }

        if (
          part.type === DECK_PART &&
          part.state === "output-available" &&
          deckResultOf(part.output)
        ) {
          return <DeckCard key={String(part.toolCallId)} part={part} />;
        }
        if (part.type.startsWith("tool-")) {
          return <ToolRow key={String(part.toolCallId)} part={part} />;
        }
        if (part.type === "data-steer") {

          const steer = part.data as { id?: string; text?: string } | undefined;
          return (
            <p
              key={`steer-${steer?.id ?? index}`}
              className="text-muted-foreground border-primary/40 border-l-2 pl-2 text-sm"
              data-slot="steer-line"
            >
              {t.steerLine(steer?.text ?? "")}
            </p>
          );
        }
        return null;
      })}
    </MessageContent>
  );
});
