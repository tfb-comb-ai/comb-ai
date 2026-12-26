"use client";

import { useChat } from "@ai-sdk/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { UIMessage } from "ai";
import { AtSign, ImageOff, Loader2, Puzzle } from "lucide-react";
import { Sparkles } from "@/components/icons/animated";
import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import { Message } from "@/components/ai-elements/message";
import {
  PromptInput,
  PromptInputBody,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTools,
  type PromptInputMessage,
} from "@/components/ai-elements/prompt-input";
import { ThinkingLoader } from "@/components/affect/thinking-loader";
import { ArtifactPane } from "@/components/assistant/artifact-pane";
import { AddAttachmentButton } from "@/components/assistant/attachments";
import { ComposerEditor, type ComposerHandle } from "@/components/assistant/composer-editor";
import { MentionMenu, useMentionSources } from "@/components/assistant/mention-menu";
import {
  MentionEnvContext,
  mentionKindLabel,
  type MentionEnv,
} from "@/components/assistant/mention-tag";
import { toast } from "sonner";

import type { ChatContextItem, FeedbackOut, FeedbackSave } from "@/lib/assistant.gen";
import { AssistantProvider } from "@/components/assistant/assistant-context";
import { EditBox, MessageRow } from "@/components/assistant/message-actions";
import { CompactionDivider, ContextUsage } from "@/components/assistant/context-usage";
import { MessageParts } from "@/components/assistant/message-parts";
import { useSheetUpload } from "@/components/assistant/upload-choice";
import { ConversationHeader } from "@/components/assistant/conversation-header";
import { ChoiceBar, TOOL_BUTTON } from "@/components/assistant/choice-bar";
import { FontSizeMenu } from "@/components/assistant/font-size-menu";
import { ContextTags } from "@/components/assistant/context-tags";
import { SpaceScope } from "@/components/assistant/space-scope";
import { useSpace } from "@/components/space-provider";
import { QueueChips } from "@/components/assistant/queue-chips";
import { SlashMenu } from "@/components/assistant/slash-menu";
import { StyleChooser } from "@/components/assistant/style-chooser";
import { useMyTemplates } from "@/lib/page-gallery/hooks";
import { rank } from "@/lib/page-gallery/library";
import { useGalleryPrefs } from "@/lib/page-gallery/prefs";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { saveToDownloadCenter } from "@/lib/download-center";
import { ApiError } from "@/lib/api";
import { readPageStyle } from "@/lib/assistant/page-style";
import { gt } from "@/lib/page-gallery/text";
import { fetchPageStatics } from "@/lib/page-kit";
import { useLocale } from "@/i18n/provider";
import { getLocale } from "@/i18n/runtime";
import {
  feedbackApi,
  useCompactSession,
  useCreateSession,
  useInvalidateSessionContext,
  usePatchSession,
  useRefreshSessions,
  useSessionGenerating,
  useSessionContext,
  useAttachments,
  useSessions,
  assistantSessions,
} from "@/lib/assistant/hooks";
import { isNothingToCompact } from "@/lib/assistant/compact-error";
import { mergeContext } from "@/lib/assistant/ask-ai";
import { getContextItems, pinContext, releaseOnceContext } from "@/lib/assistant/context-registry";
import { importPage, type PageRequest } from "@/lib/assistant/page-copy";
import { elementItem } from "@/lib/assistant/picked";
import {
  exampleQuestions,
  readRemembered,
  resolveChoice,
  thinkingLevels,
  useChatOptions,
  usePublishedForExamples,
  writeRemembered,
  effectiveModelId,
  canSeeImages,
  type Choice,
} from "@/lib/assistant/options";
import { fontVars, readFontSize, saveFontSize, type FontSize } from "@/lib/assistant/font-size";
import { createQueue, drainsAfter, type Queued, type TurnOutcome } from "@/lib/assistant/queue";
import { createDrafts, MAX_ATTACHMENTS, uploadForm } from "@/lib/assistant/attachments/drafts";
import {
  droppedFiles,
  holding,
  isSessionFull,
  listNames,
  unreadable,
} from "@/lib/assistant/attachments/input";
import {
  attachmentsOf,
  refOf,
  userParts,
  type AttachmentRef,
} from "@/lib/assistant/attachments/refs";
import { createSteers, handOver, steerIdsIn } from "@/lib/assistant/steer";
import { setLive } from "@/lib/assistant/session-status";
import { t } from "@/lib/assistant/text";
import { artifactFromPart } from "@/lib/assistant/artifacts";
import { mergeServerMeta, toDisplayMessages, type DisplayMessage } from "@/lib/assistant/branches";
import { buildIndex, indexKey } from "@/lib/assistant/charts";
import { useLatestCallback } from "@/lib/use-latest-callback";
import { copyToClipboard } from "@/lib/assistant/clipboard";
import {
  conversationTitle,
  exportFileName,
  isReceipt,
  messageCopyText,
  textOf,
} from "@/lib/assistant/conversation-text";
import { conversationToMarkdown } from "@/lib/assistant/export";
import { conversationToOpenAI } from "@/lib/assistant/openai-export";
import { createAssistantTransport } from "@/lib/assistant/transport";
import {
  registerComposer,
  registerComposerFiles,
  registerSender,
} from "@/lib/assistant/composer-bus";
import {
  buildMentionGroups,
  flatOptions,
  readRecent,
  rememberRecent,
  type MentionOption,
} from "@/lib/assistant/mention-options";
import {
  fileIdsIn,
  markOf,
  MINE,
  mentionsIn,
  rewriteFiles,
  tagMention,
  type InsertPlan,
  type Mention,
} from "@/lib/assistant/mentions";
import { useSkillMenu } from "@/lib/assistant/config-hooks";
import { expandSlash, slashView } from "@/lib/assistant/template";
import { commandOf, withPresets, type CommandName, type MenuEntry } from "@/lib/assistant/presets";
import { uuid } from "@/lib/assistant/uuid";
import type { UiPart } from "@/lib/assistant/tool-groups";


const MAX_MESSAGE_CHARS = 50_000;

const EMPTY: never[] = [];





export type ComposeRequest = {
  nonce: number;
  text?: string;
  files?: File[];

  tag?: { kind: "style" | "analysis" | "component"; id: string; name: string };
};

type ChatAction =
  | { kind: "submit"; text: string; attachments: AttachmentRef[] }
  | { kind: "edit"; id: string; text: string; attachments: AttachmentRef[] }
  | { kind: "regenerate"; id: string };


const asMessage = (text: string, attachments: AttachmentRef[]) => ({
  parts: userParts(text, attachments) as UIMessage["parts"],
});


const parseFile = (file: File) =>
  import("@/lib/assistant/attachments/parse").then((m) => m.parseAttachment(file));












const handledPageRequests = new Set<number>();

export function AssistantChat({
  sessionId,
  initialMessages,
  initialSessionBusy = false,
  onSessionCreated,
  onSwitchBranch,
  onFork,
  carryOffer = false,
  onCarry,
  onDismissCarry,
  onBranchTurnDone,
  initialQueue = [],
  initialQueuePaused = false,
  onBusyChange,
  onSender,
  active = true,
  sessionSpaceId,
  onStartNew,
  initialContext,
  suggestions,
  pageRequest,
  onBack,
  backLabel,
  welcome,
  compose,
  currentContext,
  onOpenArtifact,
  headerLeading,
}: {
  sessionId: string | null;
  initialMessages: UIMessage[];

  initialSessionBusy?: boolean;
  onSessionCreated: (id: string) => void;

  onSwitchBranch?: (messageId: string, leaving?: string) => void;

  onFork?: (messageId: string, model: string | null) => Promise<void>;

  carryOffer?: boolean;
  onCarry?: (model: string | null) => Promise<void>;
  onDismissCarry?: () => void;




  onBranchTurnDone?: (pending: Queued[], paused: boolean) => void;

  initialQueue?: Queued[];
  initialQueuePaused?: boolean;

  onBusyChange?: (busy: boolean) => void;




  onSender?: (send: ((text: string) => boolean) | undefined) => void;
  active?: boolean;

  sessionSpaceId?: string | null;

  onStartNew?: () => void;

  initialContext?: ChatContextItem[];




  pageRequest?: PageRequest & { nonce: number };

  suggestions?: string[];

  onBack?: () => void;
  backLabel?: string;

  welcome?: ReactNode;
  compose?: ComposeRequest;

  currentContext?: { kind: string; id: string } | null;

  onOpenArtifact?: (id: string) => void;

  headerLeading?: ReactNode;
}) {
  const mounted = useRef(true);
  const viewEpoch = useRef(0);
  const resumeOnMount = useRef(false);
  const { locale: uiLocale } = useLocale();
  const idRef = useRef<string | null>(sessionId);
  const create = useCreateSession();
  const refresh = useRefreshSessions();
  const { current: space } = useSpace();

  const [ownSpace, setOwnSpace] = useState<string | null | undefined>(sessionSpaceId);
  const [draft, setDraft] = useState("");

  const drafts = useMemo(
    () =>
      createDrafts({
        parse: parseFile,
        onDropped: (count) => toast.warning(t.tooManyAttachments(MAX_ATTACHMENTS, count)),
        onTooBig: (names) => toast.error(t.attachmentTooBig(listNames(names, getLocale()))),
      }),
    [],
  );
  const attached = useSyncExternalStore(drafts.subscribe, drafts.items, drafts.items);

  const sheetUpload = useSheetUpload("chat");
  const takeFiles = (files: File[]) =>
    void sheetUpload.take(files, { online: drafts.add, rest: drafts.add });

  const [uploading, setUploadingState] = useState(false);
  const uploadingRef = useRef(false);
  const setUploading = (value: boolean) => {
    uploadingRef.current = value;
    setUploadingState(value);
  };

  const skillMenu = useSkillMenu();

  const editor = useRef<ComposerHandle>(null);
  const draftMentions = useMemo(() => mentionsIn(draft), [draft]);
  const styleTag = draftMentions.find((m) => m.kind === "style") ?? null;

  const payloads = useRef(new Map<string, ChatContextItem>());
  const pageStatics = useQuery({
    queryKey: ["page-statics"],
    queryFn: fetchPageStatics,
    staleTime: Infinity,
  }).data;
  const [slashActive, setSlashActive] = useState(0);
  const [slashClosed, setSlashClosed] = useState<string | null>(null);


  const galleryPrefs = useGalleryPrefs();
  const myTemplates = useMyTemplates().data;
  const menuEntries = withPresets(skillMenu.data, rank(pageStatics?.styles ?? [], galleryPrefs), [
    ...(pageStatics?.analyses ?? []),
    ...(Array.isArray(myTemplates) ? myTemplates : []).map((t) => ({
      id: `${MINE}${t.id}`,
      name: t.name,
      description: t.description,
    })),
  ]);
  const slash = slashView(draft, menuEntries, slashClosed);
  const slashItems = slash?.items ?? [];


  const noticeInsert = (mention: Mention, plan: InsertPlan) => {
    if (plan.action === "replace")
      toast.info(t.mentionReplaced(mention.label, mentionKindLabel(mention.kind)));
    else if (plan.action === "skip")
      plan.reason === "too-many-skills"
        ? toast.error(t.tooManySkills())
        : toast.info(t.mentionDuplicate(mention.label));
    if (plan.action !== "skip") setRecent(rememberRecent(mention));
  };
  const insertMention = (mention: Mention) => {
    const handle = editor.current;
    if (!handle) return;
    noticeInsert(mention, handle.insert(mention));
  };

  const addElements = useLatestCallback((items: ChatContextItem[], text?: string): boolean => {
    if (!editor.current) return false;
    for (const item of items) {

      const kind =
        item.kind === "office" ? "office" : item.kind === "snippet" ? "snippet" : "element";
      payloads.current.set(`${kind}:${item.id}`, item);
      insertMention({ kind, id: item.id, label: item.label });
    }

    if (text)
      editor.current.type(
        text
          .split("\n")
          .map((line) => `<p>${line.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)}</p>`)
          .join(""),
      );
    return true;
  });

  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionActive, setMentionActive] = useState<string | null>(null);
  const [mentionUsed, setMentionUsed] = useState(false);
  const [recent, setRecent] = useState<Mention[]>([]);
  useEffect(() => setRecent(readRecent()), []);
  const mentionSources = useMentionSources({
    enabled: mentionUsed,
    spaceId: ownSpace === undefined ? space?.id : ownSpace,
    sessionId: idRef.current,
    styles: rank(pageStatics?.styles ?? [], galleryPrefs),
    components: pageStatics?.components ?? EMPTY,
    analyses: useMemo(
      () => [
        ...(pageStatics?.analyses ?? []),
        ...(Array.isArray(myTemplates) ? myTemplates : []).map((item) => ({
          id: `${MINE}${item.id}`,
          name: item.name,
          description: item.description,
        })),
      ],
      [pageStatics?.analyses, myTemplates],
    ),
    skills: skillMenu.data ?? EMPTY,
  });
  const mentionFiles = useAttachments(mentionUsed ? idRef.current : null).data ?? EMPTY;
  const mentionGroups = useMemo(
    () => (mentionQuery === null ? [] : buildMentionGroups(mentionSources, recent, mentionQuery)),
    [mentionSources, recent, mentionQuery],
  );
  const mentionOptions = flatOptions(mentionGroups);
  const activeOption =
    mentionOptions.find((o) => o.key === mentionActive) ?? mentionOptions[0] ?? null;
  const pickOption = (option: MentionOption) => {
    const handle = editor.current;
    if (!handle) return;
    if (option.action === "upload") {
      handle.closeMentionMenu(true);
      composer.current?.querySelector<HTMLInputElement>('input[type="file"]')?.click();
      return;
    }
    const mention = option.mention!;
    noticeInsert(mention, handle.pickMention(mention));

    if (mention.kind === "file") {
      const meta = mentionFiles.find((f) => f.id === mention.id);
      if (meta) drafts.restore([refOf(meta)]);
    }
  };
  const onMentionKey = (event: KeyboardEvent): boolean => {
    if (event.isComposing) return false;
    const list = mentionOptions;
    const at = activeOption ? list.indexOf(activeOption) : -1;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!list.length) return true;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setMentionActive(list[(at + step + list.length) % list.length]!.key);
      return true;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      if (!activeOption) return false;
      pickOption(activeOption);
      return true;
    }
    if (event.key === "Escape") {
      editor.current?.closeMentionMenu();
      return true;
    }
    return false;
  };
  const composer = useRef<HTMLDivElement>(null);
  const composed = useRef(compose?.nonce);
  useEffect(() => {
    if (!compose || composed.current === compose.nonce) return;
    composed.current = compose.nonce;
    if (compose.files?.length) drafts.add(compose.files);
    const tag = compose.tag ? tagMention(compose.tag) : null;
    if (compose.text !== undefined) {
      const named = /^\/(\S+)$/.exec(compose.text)?.[1];
      const entry = named ? menuEntries.find((e) => e.name === named) : undefined;
      if (entry) pickSlash(entry);

      else setDraft(tag ? `${markOf(tag)} ${compose.text}` : compose.text);
      if (tag) setRecent(rememberRecent(tag));
    } else if (tag) queueMicrotask(() => insertMention(tag));
    editor.current?.focus();

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compose?.nonce]);

  const [fontSize, setFontSize] = useState<FontSize>("medium");
  useEffect(() => setFontSize(readFontSize()), []);
  const changeFontSize = (next: FontSize) => {
    setFontSize(next);
    saveFontSize(next);
  };

  const [asked, setAsked] = useState<ChatContextItem[]>(initialContext ?? []);
  const askedRef = useRef(asked);
  askedRef.current = asked;
  const [editing, setEditing] = useState<string | null>(null);

  const editRef = useRef<string | null>(null);
  const branching = useRef(false);

  const sentEdit = useRef<string | null>(null);



  const options = useChatOptions().data;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const choiceRef = useRef<Choice | null>(null);
  const [choice, setChoice] = useState<Choice | null>(null);

  const sentChoice = useRef<Choice | null>(null);


  const actionPending = useRef(false);
  const sentAction = useRef<ChatAction | null>(null);
  const deferredAction = useRef<ChatAction | null>(null);
  const resumeUserId = useRef<string | null>(null);
  useEffect(() => {
    if (!options) return;

    const next = resolveChoice(options, choiceRef.current ?? readRemembered());
    if (choiceRef.current?.model === next.model) return;
    choiceRef.current = next;
    setChoice(next);
  }, [options]);

  const [plan, setPlan] = useState(false);
  const planRef = useRef(plan);
  planRef.current = plan;
  const pick = (next: Choice) => {
    choiceRef.current = next;
    setChoice(next);
    writeRemembered(next);
  };

  const transport = useMemo(
    () =>
      createAssistantTransport({
        sessionId: () => idRef.current ?? "",
        context: () => {
          const items = mergeContext(getContextItems(), askedRef.current);

          releaseOnceContext();
          return items;
        },
        locale: () => getLocale(),
        model: () => {
          sentChoice.current = choiceRef.current;
          return choiceRef.current?.model ?? null;
        },
        thinking: () => choiceRef.current?.thinking ?? null,
        plan: () => planRef.current,

        pageStyle: () => {
          const style = readPageStyle();
          const known = client.getQueryData<{ styles: { id: string }[] }>(["page-statics"]);
          return style && (!known || known.styles.some((item) => item.id === style)) ? style : null;
        },
        knownTags: () => {
          const kit = client.getQueryData<Awaited<ReturnType<typeof fetchPageStatics>>>([
            "page-statics",
          ]);
          return kit?.styles.length
            ? { styles: kit.styles.map((s) => s.id), analyses: kit.analyses.map((a) => a.id) }
            : null;
        },
        onDroppedTags: (labels) => toast.info(gt.tagMissing(labels.join("、"))),
        edit: () => {
          const id = editRef.current;
          editRef.current = null;
          sentEdit.current = id;
          return id;
        },
        resumeUserId: () => resumeUserId.current,

        mentionPayload: (kind, id) => payloads.current.get(`${kind}:${id}`),
      }),
    [],
  );
  useEffect(() => {
    mounted.current = true;

    if (resumeOnMount.current && idRef.current) {
      resumeOnMount.current = false;
      chat.clearError();
      setFollowing(false);
      setFollowError(null);
      setSessionBusy(true);
    }
    return () => {
      resumeOnMount.current = Boolean(
        idRef.current &&
        (busyRef.current || actionPending.current || attaching.current || sessionBusyRef.current),
      );
      mounted.current = false;
      viewEpoch.current += 1;
      actionPending.current = false;
      draining.current = false;
      attaching.current = false;
      followingRun.current = false;
      transport.disconnect();
    };

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transport]);
  const invalidateContext = useInvalidateSessionContext();

  const queue = useMemo(() => {
    const made = createQueue();
    initialQueue.forEach((item) => made.push(item.text, item.attachments));
    return made;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const queued = useSyncExternalStore(queue.subscribe, queue.items, queue.items);

  const steers = useMemo(createSteers, []);
  const steering = useSyncExternalStore(steers.subscribe, steers.items, steers.items);
  const altEnter = useRef(false);
  const pausedRef = useRef(initialQueuePaused);
  const draining = useRef(false);
  const [paused, setPausedState] = useState(initialQueuePaused);
  const setPaused = (value: boolean) => {
    pausedRef.current = value;
    setPausedState(value);
  };
  const finished = (outcome: TurnOutcome & { message?: UIMessage }) => {
    draining.current = false;

    if (outcome.message) steerIdsIn([outcome.message]).forEach((id) => steers.delivered(id));
    handOver(steers, queue);
    void refresh();
    void invalidateContext(idRef.current);


    const sid = idRef.current;
    if (sid && !outcome.isError && !branching.current)
      void assistantSessions
        .reload(sid)
        .then((detail) => {
          if (!mounted.current || idRef.current !== sid || busyRef.current) return;
          chat.setMessages((all) => mergeServerMeta(all as DisplayMessage[], detail.messages));
        })
        .catch(() => undefined);
    if (branching.current) {
      branching.current = false;
      setPaused(true);
      onBranchTurnDone?.(
        queue.items().map(({ text, attachments }) => ({ text, attachments })),
        userStopped.current || !drainsAfter(outcome),
      );
    }
  };

  const labelReply = (outcome: TurnOutcome & { message?: UIMessage }) => {
    const sent = sentChoice.current;
    const loaded = optionsRef.current;
    const reply = outcome.message;
    if (!sent || !loaded || !reply || reply.role !== "assistant" || outcome.isError) return;
    const modelId = effectiveModelId(loaded, sent);
    const label = loaded.models.find((m) => m.id === modelId)?.label ?? null;
    chat.setMessages((all) =>
      all.map((m) =>
        m.id === reply.id ? { ...m, metadata: { ...(m.metadata as object), model: label } } : m,
      ),
    );
  };
  const sessionBusyError = useRef(false);
  const [sessionBusy, setSessionBusy] = useState(initialSessionBusy);
  const sessionBusyRef = useRef(sessionBusy);
  sessionBusyRef.current = sessionBusy;
  const followingRun = useRef(false);
  const attaching = useRef(false);
  const [following, setFollowing] = useState(false);
  const [followError, setFollowError] = useState<Error | null>(null);
  const followRequestError = useRef<Error | null>(null);
  const followOutcome = useRef<TurnOutcome>({});
  const userStopped = useRef(false);
  useEffect(() => {
    if (initialSessionBusy) setSessionBusy(true);
  }, [initialSessionBusy]);
  const chat = useChat({
    transport,
    messages: initialMessages,
    experimental_throttle: 50,

    generateId: uuid,
    onFinish: (outcome: TurnOutcome & { message?: UIMessage }) => {
      if (!mounted.current) return;
      actionPending.current = false;
      if (sessionBusyError.current) {
        sessionBusyError.current = false;
        const action = sentAction.current;
        if (action?.kind === "submit") queue.prepend(action.text, action.attachments);
        else deferredAction.current = action;
        branching.current = false;
        setPaused(false);
        setSessionBusy(true);
        return;
      }
      if (followingRun.current) {
        followOutcome.current = outcome;
        return;
      }
      finished(outcome);
      labelReply(outcome);
      if (userStopped.current || !drainsAfter(outcome)) setPaused(true);
    },
    onError: (error) => {
      if (!mounted.current) return;
      actionPending.current = false;
      if (error instanceof ApiError && error.code === "SESSION_BUSY") {
        sessionBusyError.current = true;
        setSessionBusy(true);
      } else if (followingRun.current) {
        followRequestError.current = error;
      } else {
        setPaused(true);
      }
    },
  });
  const busy = chat.status === "submitted" || chat.status === "streaming";
  const busyRef = useRef(false);
  busyRef.current = busy;


  const generated = useRef(false);
  if (busy) generated.current = true;
  const errorRef = useRef(chat.error);
  errorRef.current = chat.error;
  const sessionState = useSessionGenerating(idRef.current, sessionBusy && !busy && !following);



  useEffect(() => {
    const detail = sessionState.data;
    if (
      !sessionBusy ||
      busy ||
      attaching.current ||
      sessionState.isFetching ||
      !detail ||
      followError
    )
      return;
    const sid = idRef.current;
    if (!sid) return;
    const epoch = viewEpoch.current;
    attaching.current = true;
    void (async () => {
      try {
        chat.clearError();
        const parentAt = detail.messages.findLastIndex((m) => m.role === "user");
        chat.setMessages(
          toDisplayMessages(
            detail.session.generating ? detail.messages.slice(0, parentAt + 1) : detail.messages,
          ),
        );
        if (detail.session.generating) {
          resumeUserId.current = detail.messages[parentAt]?.id ?? null;
          followingRun.current = true;
          followOutcome.current = {};
          followRequestError.current = null;
          setFollowing(true);
          await chat.resumeStream();
        }
        if (!mounted.current || viewEpoch.current !== epoch) return;
        const latest = detail.session.generating ? await assistantSessions.reload(sid) : detail;
        if (!mounted.current || viewEpoch.current !== epoch) return;
        chat.setMessages(toDisplayMessages(latest.messages));
        if (latest.session.generating) {
          if (followRequestError.current) throw followRequestError.current;
          return;
        }
        setSessionBusy(false);
        const answer = latest.messages.at(-1);
        setPaused(
          userStopped.current ||
            answer?.role !== "assistant" ||
            answer?.status === "interrupted" ||
            answer?.status === "error" ||
            !drainsAfter(followOutcome.current),
        );
        userStopped.current = false;
        void refresh();
        void invalidateContext(sid);
      } catch (error) {
        if (!mounted.current || viewEpoch.current !== epoch) return;
        setFollowError(error instanceof Error ? error : new Error(String(error)));
        setPaused(true);
      } finally {
        if (viewEpoch.current === epoch) {
          followingRun.current = false;
          attaching.current = false;
          setFollowing(false);
        }
      }
    })();

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionBusy, sessionState.dataUpdatedAt, sessionState.isFetching, followError]);



  useEffect(() => {
    if (!active) return;
    const sync = async () => {
      const sid = idRef.current;
      const epoch = viewEpoch.current;
      const recovering = () =>
        errorRef.current || pausedRef.current || deferredAction.current || queue.items().length;
      if (!sid || busyRef.current || attaching.current || actionPending.current || recovering())
        return;
      try {
        const latest = await assistantSessions.reload(sid);
        if (
          !mounted.current ||
          viewEpoch.current !== epoch ||
          busyRef.current ||
          attaching.current ||
          actionPending.current ||
          recovering()
        )
          return;
        if (latest.session.generating) setSessionBusy(true);
        else chat.setMessages(toDisplayMessages(latest.messages));
      } catch {

      }
    };
    void sync();
    const visible = () => {
      if (document.visibilityState === "visible") void sync();
    };
    window.addEventListener("focus", visible);
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.removeEventListener("focus", visible);
      document.removeEventListener("visibilitychange", visible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
  useEffect(() => {
    onBusyChange?.(busy || sessionBusy);
    const id = idRef.current;
    if (id) setLive(id, busy || sessionBusy);
    return () => {
      if (id) setLive(id, false);
      onBusyChange?.(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, sessionBusy]);

  const pickSlash = (item: MenuEntry) => {
    setSlashActive(0);

    if (item.kind === "template" || (item.kind === "command" && item.args)) {
      setDraft(`/${item.name} `);
      return;
    }
    if (item.kind === "command") {
      setDraft("");
      runCommand(item.name as CommandName, "");
      return;
    }

    const mention: Mention | null =
      (item.kind === "style" || item.kind === "analysis") && item.ref
        ? tagMention({ kind: item.kind, id: item.ref, name: item.name })
        : item.kind === "skill"
          ? { kind: "skill", id: item.name, label: item.name }
          : null;
    setDraft(mention ? `${markOf(mention)} ` : "");
    if (mention) setRecent(rememberRecent(mention));
  };


  const ensureSession = async (): Promise<string | null> => {
    if (idRef.current) return idRef.current;
    const epoch = viewEpoch.current;
    const created = await create.mutateAsync(space?.id);
    if (!mounted.current || viewEpoch.current !== epoch) return null;
    idRef.current = created.id;
    setOwnSpace(created.space_id ?? null);
    onSessionCreated(created.id);
    return created.id;
  };

  const submit = async ({ text }: PromptInputMessage) => {

    const command = commandOf(text, menuEntries);
    if (command) {
      setDraft("");
      runCommand(command.name, command.args);
      return;
    }

    let content = (expandSlash(text, menuEntries)?.text ?? text).trim();
    const hasFiles = drafts.items().length > 0;
    if ((!content && !hasFiles) || uploadingRef.current) return;

    const extra = drafts.items().length - MAX_ATTACHMENTS;
    if (extra > 0) {
      toast.error(t.removeAttachmentsFirst(MAX_ATTACHMENTS, extra));
      return;
    }
    const alt = altEnter.current;
    altEnter.current = false;


    if ((busy || sessionBusy) && !alt && !hasFiles && idRef.current) {
      const item = { id: uuid(), text: content };
      steers.add(item);
      setDraft("");
      assistantSessions.steer(idRef.current, item).catch(() => {
        steers.remove(item.id);
        queue.push(content);
      });
      return;
    }

    let attachments: AttachmentRef[] = [];
    if (hasFiles) {
      const epoch = viewEpoch.current;


      const uploaded = await holding(setUploading, async () => {
        try {
          const sid = await ensureSession();
          if (!sid) return null;
          return await drafts.upload(async (item) =>
            refOf(await assistantSessions.uploadAttachment(sid, uploadForm(item))),
          );
        } catch (error) {
          if (mounted.current && viewEpoch.current === epoch)
            toast.error(
              isSessionFull(error)
                ? t.sessionAttachmentsFull()
                : t.attachmentUploadFailed(error instanceof Error ? error.message : String(error)),
            );
          return null;
        } finally {

          void client.invalidateQueries({ queryKey: ["assistant", "attachments"] });
        }
      });
      if (!uploaded || !mounted.current || viewEpoch.current !== epoch) return;
      attachments = uploaded;

      content = rewriteFiles(
        content,
        new Map(drafts.items().flatMap((d) => (d.ref?.id ? [[d.key, d.ref.id] as const] : []))),
      );
    }

    const clearComposer = () => {
      setDraft((current) => (current === text ? "" : current));
      drafts.drop(attachments);
    };
    if (busyRef.current || sessionBusyRef.current || actionPending.current) {
      queue.push(content, attachments);
      clearComposer();
      return;
    }
    actionPending.current = true;
    sentAction.current = { kind: "submit", text: content, attachments };
    userStopped.current = false;
    setPaused(false);
    try {
      if (!(await ensureSession())) return;
      clearComposer();
      await chat.sendMessage(asMessage(content, attachments));
    } catch {
      actionPending.current = false;
    }
  };




  useEffect(() => {
    if (chat.status === "submitted" || chat.status === "streaming") {
      draining.current = false;
      return;
    }

    if (sessionBusy || draining.current || pausedRef.current || actionPending.current) return;
    const deferred = deferredAction.current;
    if (deferred) {
      deferredAction.current = null;
      actionPending.current = true;
      sentAction.current = deferred;
      branching.current = true;
      const failed = (error: unknown) => {
        actionPending.current = false;
        branching.current = false;
        setPaused(true);
        setFollowError(error instanceof Error ? error : new Error(String(error)));
      };
      if (deferred.kind === "edit") {
        editRef.current = deferred.id;
        void chat.sendMessage(asMessage(deferred.text, deferred.attachments)).catch(failed);
      } else if (deferred.kind === "regenerate") {
        void chat.regenerate({ messageId: deferred.id }).catch(failed);
      }
      return;
    }
    const next = queue.take();
    if (!next) return;
    draining.current = true;
    actionPending.current = true;
    sentAction.current = { kind: "submit", text: next.text, attachments: next.attachments };
    void chat.sendMessage(asMessage(next.text, next.attachments)).catch(() => {
      actionPending.current = false;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.status, queued, paused, sessionBusy]);

  const context = useSessionContext(idRef.current).data;
  const last = chat.messages[chat.messages.length - 1];
  const lastAssistantHasToolError =
    last?.role === "assistant" &&
    last.parts.some(
      (part) =>
        part.type.startsWith("tool-") && (part as { state?: string }).state === "output-error",
    );
  const builtIndex = useMemo(
    () => buildIndex(chat.messages.map((m) => ({ role: m.role, parts: m.parts as UiPart[] }))),
    [chat.messages],
  );
  const builtKey = indexKey(builtIndex);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const index = useMemo(() => builtIndex, [builtKey]);
  const sendText = (text: string): boolean => {
    if (!text.trim() || busyRef.current || sessionBusy || actionPending.current) return false;
    actionPending.current = true;
    sentAction.current = { kind: "submit", text, attachments: [] };
    userStopped.current = false;
    setPaused(false);
    void chat.sendMessage({ text }).catch(() => {
      actionPending.current = false;
    });
    return true;
  };
  const sender = useLatestCallback((text: string) => sendText(text));
  const canSendNow = !(busy || sessionBusy);
  useEffect(() => {
    onSender?.(canSendNow ? sender : undefined);
    return () => onSender?.(undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canSendNow]);
  const emptyChat = chat.messages.length === 0;
  const published = usePublishedForExamples(emptyChat && Boolean(options));
  const examples = useMemo(
    () =>
      exampleQuestions(options?.examples ?? [], published.data ?? [], {
        trend: t.exampleTrend,
        top: t.exampleTop,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [options?.examples, published.data, uiLocale],
  );
  const lastUser = chat.messages.map((m) => m.role).lastIndexOf("user");
  const edit = (messageId: string, text: string) => {
    const at = chat.messages.findIndex((m) => m.id === messageId);

    const original = at < 0 ? null : chat.messages[at]!;
    const before = new Set(original ? fileIdsIn(textOf(original)) : []);
    const after = new Set(fileIdsIn(text));
    const attachments = (original ? attachmentsOf(original.parts as UiPart[]) : []).filter(
      (a) => !a.id || !before.has(a.id) || after.has(a.id),
    );
    if (at < 0 || busy || sessionBusy || actionPending.current) return;
    if (!text.trim() && !attachments.length) return;
    actionPending.current = true;
    sentAction.current = { kind: "edit", id: messageId, text, attachments };
    userStopped.current = false;
    setPaused(false);
    editRef.current = messageId;
    branching.current = true;
    setEditing(null);
    chat.setMessages(chat.messages.slice(0, at));
    void chat.sendMessage(asMessage(text, attachments)).catch(() => {
      actionPending.current = false;
    });
  };




  const retry = () => {
    if (busyRef.current || actionPending.current) return;
    actionPending.current = true;
    userStopped.current = false;
    setPaused(false);
    const at = chat.messages.length - 1;
    const failed = chat.messages[at];
    if (chat.error instanceof ApiError && failed?.role === "user") {
      editRef.current = sentEdit.current;
      branching.current = sentEdit.current !== null;
      chat.setMessages(chat.messages.slice(0, at));
      void chat
        .sendMessage(asMessage(textOf(failed), attachmentsOf(failed.parts as UiPart[])))
        .catch(() => {
          actionPending.current = false;
        });
      return;
    }
    void chat.regenerate().catch(() => {
      actionPending.current = false;
    });
  };
  const regenerate = (messageId: string) => {
    if (busyRef.current || sessionBusy || actionPending.current) return;
    actionPending.current = true;
    sentAction.current = { kind: "regenerate", id: messageId };
    userStopped.current = false;
    setPaused(false);
    branching.current = true;
    void chat.regenerate({ messageId }).catch(() => {
      actionPending.current = false;
    });
  };

  const stop = async () => {
    const sid = idRef.current;
    if (!sid) return;
    const epoch = viewEpoch.current;
    try {
      userStopped.current = true;
      setPaused(true);
      await assistantSessions.stop(sid);
      if (!mounted.current || viewEpoch.current !== epoch) return;
      await chat.stop();
      if (!followingRun.current) {
        const latest = await assistantSessions.reload(sid);
        if (!mounted.current || viewEpoch.current !== epoch) return;
        chat.setMessages(toDisplayMessages(latest.messages));
        setSessionBusy(latest.session.generating === true);
        userStopped.current = false;
      }
    } catch (error) {
      if (!mounted.current || viewEpoch.current !== epoch) return;
      setFollowError(error instanceof Error ? error : new Error(String(error)));
    }
  };


  const onRegenerate = useLatestCallback(regenerate);

  const [ratings, setRatings] = useState<Record<string, FeedbackOut | null>>({});
  const onRate = useLatestCallback(async (messageId: string, body: FeedbackSave | null) => {
    const session = idRef.current;
    if (!session) return;
    try {
      const saved = body
        ? await feedbackApi.save(session, messageId, body)
        : (await feedbackApi.withdraw(session, messageId), null);
      setRatings((current) => ({ ...current, [messageId]: saved }));
      if (body) toast.success(t.feedbackThanks());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
      throw error;
    }
  });

  const onSwitch = useLatestCallback((id: string) =>
    onSwitchBranch?.(id, chat.messages.at(-1)?.id),
  );
  const [forking, setForking] = useState(false);
  const onForkHere = useLatestCallback((id: string) => {
    if (!onFork || forking) return;
    setForking(true);
    toast.info(t.forking());
    onFork(id, choiceRef.current?.model ?? null)
      .catch((error: Error) => toast.error(t.forkFailed(error.message)))
      .finally(() => mounted.current && setForking(false));
  });
  const [carrying, setCarrying] = useState(false);



  const sessions = useSessions("", false, Boolean(idRef.current));
  const patchSession = usePatchSession();
  const listedTitle = sessions.data?.find((s) => s.id === idRef.current)?.title;
  const renamed = patchSession.isPending ? patchSession.variables?.patch.title : undefined;
  const title =
    renamed ||
    listedTitle ||
    conversationTitle(chat.messages.map((m) => ({ role: m.role, parts: m.parts as UiPart[] })));
  const asMessages = () => chat.messages.map((m) => ({ role: m.role, parts: m.parts as UiPart[] }));
  const markdown = () =>
    conversationToMarkdown(asMessages(), {
      title: title ?? t.conversation(),
      exportedAt: new Date(),
    });
  const exportMarkdown = () =>
    void saveToDownloadCenter(
      markdown(),
      exportFileName(title ?? "", "md", t.conversation()),
      "text/markdown;charset=utf-8",
    );
  const exportJson = () =>
    void saveToDownloadCenter(
      JSON.stringify(
        conversationToOpenAI(title ?? t.conversation(), asMessages(), new Date()),
        null,
        2,
      ),
      exportFileName(title ?? "", "json", t.conversation()),
      "application/json;charset=utf-8",
    );
  const copyConversation = async () => {
    if (await copyToClipboard(markdown())) toast.success(t.copied());
  };


  const compactSession = useCompactSession(idRef.current);
  const runCommand = (name: CommandName, args: string) => {
    const sid = idRef.current;
    const lastReply = [...chat.messages].reverse().find((m) => m.role === "assistant");
    const q = args.trim().toLowerCase();
    const toDefault = q === "default" || q === "默认";
    switch (name) {
      case "new":
        onStartNew?.();
        return;
      case "export":
        if (chat.messages.length === 0) toast.info(t.cmdNoSession());
        else exportMarkdown();
        return;
      case "copy":
        if (!lastReply) toast.info(t.cmdNothingToCopy());
        else
          void copyToClipboard(messageCopyText(lastReply)).then(
            (ok) => ok && toast.success(t.cmdCopied()),
          );
        return;
      case "name":
        if (!sid) toast.info(t.cmdNoSession());
        else if (!args.trim()) toast.info(t.cmdNeedsArg(t.cmdNameArgs()));
        else
          patchSession.mutate(
            { id: sid, patch: { title: args.trim().slice(0, 200) } },
            {
              onSuccess: () => toast.success(t.cmdRenamed(args.trim())),
              onError: (error) => toast.error(error.message),
            },
          );
        return;
      case "compact":
        if (!sid) toast.info(t.cmdNoSession());
        else
          compactSession.mutate(args, {
            onSuccess: () => toast.success(t.cmdCompacted()),
            onError: (error) =>
              isNothingToCompact(error)
                ? toast.info(t.nothingToCompact())
                : toast.error(t.compactFailed(error.message)),
          });
        return;
      case "fork":
        if (!sid || !lastReply) toast.info(t.cmdNoSession());
        else onForkHere(lastReply.id);
        return;
      case "model": {
        if (!options || !choice) return;
        if (!q || toDefault) {
          pick(resolveChoice(options, { model: null, thinking: choice.thinking }));
          toast.success(t.cmdModelSet(t.modelAuto("—")));
          return;
        }
        const found =
          options.models.find((m) => m.id === args.trim() || m.label.toLowerCase() === q) ??
          options.models.find((m) => m.label.toLowerCase().includes(q));
        if (!found) {
          toast.error(
            t.cmdUnknownChoice(args.trim(), options.models.map((m) => m.label).join("、")),
          );
          return;
        }
        pick(resolveChoice(options, { model: found.id, thinking: choice.thinking }));
        toast.success(t.cmdModelSet(found.label));
        return;
      }
      case "thinking": {
        if (!options || !choice) return;
        const levels = thinkingLevels(options, choice);
        if (levels.length === 0) {
          toast.info(t.cmdThinkingNone());
          return;
        }
        if (!q || toDefault) {
          pick({ model: choice.model });
          toast.success(t.thinkingOption(t.thinkingProviderDefault()));
          return;
        }
        const level = levels.find((l) => l.id === q || l.label.toLowerCase() === q);
        if (!level) {
          toast.error(t.cmdUnknownChoice(args.trim(), levels.map((l) => l.label).join("、")));
          return;
        }
        pick({ model: choice.model, thinking: level.id });
        toast.success(t.thinkingOption(level.label));
        return;
      }
    }
  };



  const client = useQueryClient();
  const [ownArtifactId, setArtifactId] = useState<string | null>(null);
  const artifactId = onOpenArtifact ? null : ownArtifactId;
  const showArtifact = onOpenArtifact ?? setArtifactId;


  useEffect(() => {
    if (!pageRequest || handledPageRequests.has(pageRequest.nonce)) return;
    const { nonce, page, items, text, mode, query } = pageRequest;
    const run = async () => {
      handledPageRequests.add(nonce);
      try {
        const sid = await ensureSession();
        if (!sid) return;
        const copy = await importPage(sid, page);
        void client.invalidateQueries({ queryKey: ["assistant", "artifacts", sid] });
        showArtifact(copy.id);
        const at = { id: copy.id, version: copy.latest_version };
        const picked = items.map((one) => elementItem(at, one));

        if (mode !== "send") addElements(picked);

        else
          for (const item of picked)
            pinContext(
              query ? { ...item, query: query as unknown as Record<string, unknown> } : item,
              { once: true },
            );
        if (mode === "send" && !sendText(text)) {
          releaseOnceContext();
          toast.error(t.stillGenerating());
        }
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error));
      }
    };



    const timer = setTimeout(() => void run(), 0);
    return () => clearTimeout(timer);

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageRequest?.nonce]);


  useEffect(() => {

    queueMicrotask(() => syncFiles(drafts.items()));
  }, [attached, draft]);
  const syncFiles = (items: typeof attached) => {
    const handle = editor.current;
    if (!handle) return;
    const keys = new Set(items.map((d) => d.key));
    handle.remove((m) => m.kind === "file" && !keys.has(m.id));
    const present = new Set(handle.mentions().flatMap((m) => (m.kind === "file" ? [m.id] : [])));
    for (const item of items)
      if (!present.has(item.key)) handle.insert({ kind: "file", id: item.key, label: item.name });
  };

  useEffect(() => {
    if (!active) return;
    return registerComposer(addElements);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  useEffect(() => {
    if (!active) return;
    return registerSender((text) => sender(text));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  useEffect(() => {
    if (!active) return;
    return registerComposerFiles((files) => drafts.add(files));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
  const refs = useMemo(
    () =>
      chat.messages.flatMap((m) =>
        (m.parts as UiPart[]).flatMap((p) => {
          const ref = artifactFromPart(p);
          return ref ? [ref] : [];
        }),
      ),
    [chat.messages],
  );

  const order = (ref: { version: number; step: number }) => ref.version * 10_000 + ref.step;
  const seen = useRef<Map<string, number> | null>(null);
  if (seen.current === null)
    seen.current = new Map(
      initialMessages.flatMap((m) =>
        (m.parts as UiPart[]).flatMap((p) => {
          const ref = artifactFromPart(p);
          return ref ? ([[ref.id, order(ref)]] as const) : [];
        }),
      ),
    );
  const signature = refs.map((r) => `${r.id}@${r.version}.${r.step}`).join(",");
  useEffect(() => {
    const known = seen.current!;
    for (const ref of refs) {
      if ((known.get(ref.id) ?? 0) >= order(ref)) continue;
      const isNew = !known.has(ref.id);
      known.set(ref.id, order(ref));
      const sid = idRef.current;
      void client.invalidateQueries({ queryKey: ["assistant", "artifact", sid, ref.id] });
      void client.invalidateQueries({ queryKey: ["assistant", "artifacts", sid] });
      if (isNew && generated.current) showArtifact(ref.id);
    }

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);


  const mentionEnv = useMemo<MentionEnv>(
    () => ({
      info: (m) => {
        if (m.kind === "file") {
          const item = attached.find((d) => d.key === m.id);
          if (!item) return undefined;
          return {
            size: item.size,
            busy:
              item.status === "parsing"
                ? t.attachmentReading()
                : item.status === "uploading"
                  ? t.attachmentUploading()
                  : undefined,
            error: item.error,
            unreadable: unreadable({ kind: (item.ref ?? item.parsed)?.kind, source: "upload" }),
          };
        }
        if (m.kind === "style") {
          const found = pageStatics?.styles.find((x) => x.id === m.id);
          return found && { description: found.description, swatches: found.swatches };
        }
        if (m.kind === "component") {
          const found = pageStatics?.components.find((c) => `${c.id}@${c.version}` === m.id);
          return found && { description: found.description };
        }
        if (m.kind === "analysis")
          return { description: pageStatics?.analyses.find((a) => a.id === m.id)?.description };
        if (m.kind === "template")
          return {
            description: (Array.isArray(myTemplates) ? myTemplates : []).find((x) => x.id === m.id)
              ?.description,
          };
        if (m.kind === "skill")
          return { description: skillMenu.data?.find((x) => x.name === m.id)?.description };
        return undefined;
      },
      open: (m) => {
        if (m.kind === "artifact") return showArtifact(m.id);

        const sid = idRef.current;
        if (m.kind !== "file" || !sid || attached.some((d) => d.key === m.id)) return;
        void assistantSessions
          .attachmentRaw(sid, m.id)
          .then((blob) => saveToDownloadCenter(blob, m.label, blob.type))
          .catch((error: unknown) =>
            toast.error(
              t.attachmentDownloadFailed(error instanceof Error ? error.message : String(error)),
            ),
          );
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [attached, pageStatics, myTemplates, skillMenu.data],
  );

  return (
    <MentionEnvContext.Provider value={mentionEnv}>
      <AssistantProvider
        index={index}
        sendText={busy || sessionBusy ? undefined : sendText}
        openArtifact={showArtifact}
        spaceId={ownSpace ?? null}
        sessionId={idRef.current}
      >
        <div
          className={
            artifactId
              ? "grid h-full min-h-0 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]"
              : "h-full min-h-0"
          }
        >
          <div
            ref={composer}
            className="flex h-full min-h-0 min-w-0 flex-col"
            style={fontVars(fontSize)}
            data-font-size={fontSize}
            data-slot="conversation-view"


            onDragOver={(event) => {
              if (event.dataTransfer.types.includes("Files")) event.preventDefault();
            }}
            onDrop={(event) => {
              const files = droppedFiles(event);
              if (!files) return;
              event.preventDefault();
              takeFiles(files);
            }}
          >
            <ConversationHeader
              title={title}
              sessionId={idRef.current}
              hasMessages={chat.messages.length > 0}
              busy={busy || sessionBusy}
              leading={headerLeading}
              onBack={onBack}
              backLabel={backLabel}
              onRename={(next) => {
                const sid = idRef.current;
                if (!sid) return;
                patchSession.mutate(
                  { id: sid, patch: { title: next.slice(0, 200) } },
                  { onError: (error) => toast.error(error.message) },
                );
              }}
              onCopyAll={() => void copyConversation()}
              onExportMarkdown={exportMarkdown}
              onExportJson={exportJson}
              extra={<FontSizeMenu size={fontSize} onChange={changeFontSize} />}
            />
            <Conversation className="min-h-0 flex-1">
              <ConversationContent>
                {chat.messages.length === 0 && welcome && !suggestions?.length ? (
                  welcome
                ) : chat.messages.length === 0 ? (
                  <ConversationEmptyState>
                    <div className="text-muted-foreground">
                      <Sparkles className="size-6" />
                    </div>
                    <div className="space-y-1">
                      <h3 className="text-sm font-medium">{t.emptyTitle()}</h3>
                      <p className="text-muted-foreground text-sm">{t.emptyDescription()}</p>
                    </div>
                    {suggestions?.length ? (
                      <div className="mt-2 w-full max-w-xl space-y-2" data-slot="ask-suggestions">
                        <p className="text-muted-foreground text-xs">{t.askAiShortcuts()}</p>
                        <ul className="flex flex-wrap justify-center gap-2">
                          {suggestions.map((suggestion) => (
                            <li key={suggestion}>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-auto max-w-full py-1.5 text-left whitespace-normal"
                                onClick={() => void submit({ text: suggestion, files: [] })}
                              >
                                {suggestion}
                              </Button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : examples.length > 0 ? (
                      <div className="mt-2 w-full max-w-xl space-y-2" data-slot="examples">
                        <p className="text-muted-foreground text-xs">{t.examplesHeading()}</p>
                        <ul className="flex flex-wrap justify-center gap-2">
                          {examples.map((example) => (
                            <li key={example}>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-auto max-w-full py-1.5 text-left whitespace-normal"
                                onClick={() => void submit({ text: example, files: [] })}
                              >
                                {example}
                              </Button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </ConversationEmptyState>
                ) : (
                  chat.messages.map((message, at) => (
                    <Fragment key={message.id}>
                      {context?.summary && context.kept_from === message.id ? (
                        <CompactionDivider summary={context.summary} />
                      ) : null}

                      <Message from={message.role} data-message-id={message.id}>
                        {editing === message.id ? (
                          <EditBox
                            initial={textOf(message)}
                            onSave={(text) => edit(message.id, text)}
                            onCancel={() => setEditing(null)}
                          />
                        ) : (
                          <MessageParts
                            role={message.role}
                            messageId={message.id}
                            parts={message.parts as UiPart[]}
                            streaming={chat.status === "streaming" && message === last}
                            answered={at < lastUser}
                          />
                        )}
                        {editing !== message.id &&
                        !isReceipt(message) &&
                        !((busy || sessionBusy) && message === last) ? (
                          <MessageRow
                            message={message as DisplayMessage}
                            busy={busy || sessionBusy}
                            onEdit={setEditing}
                            onRegenerate={onRegenerate}
                            onSwitch={onSwitch}
                            onFork={onFork && !forking ? onForkHere : undefined}
                            feedback={
                              message.id in ratings
                                ? ratings[message.id]
                                : (message as DisplayMessage).metadata?.feedback
                            }
                            onRate={onRate}
                          />
                        ) : null}
                      </Message>
                    </Fragment>
                  ))
                )}
                {chat.status === "submitted" ? (
                  <ThinkingLoader variant="plain" size="sm" phases={[t.thinking()]} />
                ) : null}
                {followError || (sessionBusy && sessionState.error) ? (
                  <Alert variant="destructive" role="alert">
                    <AlertDescription className="flex items-center justify-between gap-3">
                      <span>
                        {t.answerFailed()}：{(followError ?? sessionState.error)?.message}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setFollowError(null);
                          setSessionBusy(true);
                          void sessionState.refetch();
                        }}
                      >
                        {t.retry()}
                      </Button>
                    </AlertDescription>
                  </Alert>
                ) : null}
                {chat.error && !lastAssistantHasToolError && !sessionBusy && !followError ? (
                  <Alert variant="destructive" role="alert">
                    <AlertDescription className="flex items-center justify-between gap-3">
                      <span>{`${t.answerFailed()}：${chat.error.message}`}</span>
                      <Button type="button" size="sm" variant="outline" onClick={retry}>
                        {t.retry()}
                      </Button>
                    </AlertDescription>
                  </Alert>
                ) : null}
              </ConversationContent>
              <ConversationScrollButton />
            </Conversation>
            {busy || sessionBusy ? (
              <div
                role="status"
                data-slot="assistant-run-status"
                className="text-primary border-primary/20 bg-primary/5 mt-2 flex items-center gap-2 rounded-md border px-3 py-2 text-xs"
              >
                <Loader2 className="size-3.5 shrink-0 animate-spin" />
                <span>{sessionBusy && !following ? t.reconnecting() : t.generating()}</span>
                <span className="text-muted-foreground ml-auto" data-slot="steer-hint">
                  {t.steerHint()}
                </span>
              </div>
            ) : null}
            <QueueChips
              steers={steering}
              onWithdraw={(id) => {
                steers.remove(id);
                if (idRef.current) void assistantSessions.withdrawSteer(idRef.current, id);
              }}
              items={queued}
              paused={paused && !busy && !sessionBusy}
              onRemove={queue.remove}
              onResume={() => setPaused(false)}
            />
            <SpaceScope owner={ownSpace} onStartNew={onStartNew} />
            <ContextTags
              current={currentContext}
              asked={asked}
              onDismissAsked={(item) =>
                setAsked((list) => list.filter((a) => a.kind !== item.kind || a.id !== item.id))
              }
            />
            {carryOffer && onCarry ? (
              <div
                className="text-muted-foreground mt-2 flex items-center justify-between gap-2 rounded-md border px-3 py-1.5 text-xs"
                data-slot="carry-offer"
              >
                <span>{t.carryOffer()}</span>
                <span className="flex shrink-0 gap-1">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={carrying || busy || sessionBusy}
                    onClick={() => {
                      setCarrying(true);
                      onCarry(choiceRef.current?.model ?? null)
                        .catch((error: Error) => toast.error(t.carryFailed(error.message)))
                        .finally(() => mounted.current && setCarrying(false));
                    }}
                  >
                    {carrying ? t.carrying() : t.carryAccept()}
                  </Button>
                  <Button type="button" size="xs" variant="ghost" onClick={onDismissCarry}>
                    {t.carryDismiss()}
                  </Button>
                </span>
              </div>
            ) : null}
            {slash ? (
              <SlashMenu
                items={slashItems}
                empty={slash.empty}
                active={slashActive}
                onPick={pickSlash}
              />
            ) : null}
            {mentionQuery !== null ? (
              <MentionMenu
                groups={mentionGroups}
                active={activeOption?.key ?? null}
                onActive={setMentionActive}
                onPick={pickOption}
              />
            ) : null}
            {!canSeeImages(options, choice) &&
            attached.some((item) => (item.ref ?? item.parsed)?.kind === "image") ? (
              <div
                className="mt-2 flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400"
                data-slot="no-vision-warning"
                title={t.noVisionHint()}
              >
                <ImageOff className="size-3.5 shrink-0" />
                <span>{t.noVision()}</span>
              </div>
            ) : null}
            {sheetUpload.element}
            <PromptInput

              className="[&>[data-slot=input-group]]:bg-background dark:[&>[data-slot=input-group]]:bg-background mt-2 [&>[data-slot=input-group]]:rounded-2xl [&>[data-slot=input-group]]:shadow-xs [&>[data-slot=input-group]]:transition-[border-color,box-shadow] [&>[data-slot=input-group]]:duration-200 [&>[data-slot=input-group]]:focus-within:shadow-md"
              multiple
              onFiles={takeFiles}
              onSubmit={(message) => void submit(message)}
            >
              <PromptInputBody

                onKeyDownCapture={(event) => {
                  if (event.key === "Enter") altEnter.current = event.altKey;

                  if (slash && slashItems.length === 0 && event.key === "Escape") {
                    event.preventDefault();
                    setSlashClosed(draft);
                    return;
                  }
                  if (slashItems.length === 0) return;
                  const last = slashItems.length - 1;
                  const keys: Record<string, () => void> = {
                    ArrowDown: () => setSlashActive((i) => (i >= last ? 0 : i + 1)),
                    ArrowUp: () => setSlashActive((i) => (i <= 0 ? last : i - 1)),
                    Enter: () => pickSlash(slashItems[Math.min(slashActive, last)]!),
                    Tab: () => pickSlash(slashItems[Math.min(slashActive, last)]!),
                    Escape: () => setSlashClosed(draft),
                  };
                  const action = keys[event.key];
                  if (!action || event.nativeEvent.isComposing) return;
                  event.preventDefault();
                  event.stopPropagation();
                  action();
                }}
                onKeyDown={(event) => {

                  if (event.key !== "ArrowUp" || draft !== "") return;
                  const item = queue.popLast();
                  if (item === undefined) return;
                  event.preventDefault();
                  setDraft(item.text);
                  drafts.restore(item.attachments);
                }}
              >
                <ComposerEditor
                  ref={editor}
                  name="message"
                  value={draft}
                  placeholder={t.composerPlaceholder()}
                  maxLength={MAX_MESSAGE_CHARS}
                  onChange={(next) => {
                    setDraft(next);
                    setSlashActive(0);
                  }}
                  onPasteFiles={takeFiles}
                  onRemovedFiles={(keys) => keys.forEach((key) => drafts.remove(key))}
                  onMentionQuery={(query) => {
                    setMentionQuery(query);
                    setMentionActive(null);
                    if (query !== null) setMentionUsed(true);
                  }}
                  onMentionKey={onMentionKey}
                />
              </PromptInputBody>

              <PromptInputFooter className="@container/composer">
                <PromptInputTools className="min-w-0 flex-1 gap-0.5 overflow-hidden">
                  <AddAttachmentButton disabled={uploading} />
                  <button
                    type="button"
                    className={TOOL_BUTTON}
                    aria-label={t.pickSkill()}
                    title={t.pickSkill()}
                    data-slot="skill-button"

                    disabled={draft !== "" && !draft.startsWith("/")}
                    onClick={() => {
                      if (draft === "") setDraft("/");
                      setSlashClosed(null);
                      editor.current?.focus();
                    }}
                  >
                    <Puzzle className="size-4" aria-hidden />
                    <span className="hidden @[30rem]/composer:inline">{t.skill()}</span>
                  </button>
                  <button
                    type="button"
                    className={TOOL_BUTTON}
                    aria-label={t.mentionHint()}
                    title={t.mentionHint()}
                    data-slot="mention-button"

                    onClick={() => editor.current?.type("@")}
                  >
                    <AtSign className="size-4" aria-hidden />
                    <span className="hidden @[36rem]/composer:inline">{t.mention()}</span>
                  </button>
                  <StyleChooser
                    className={TOOL_BUTTON}
                    current={styleTag?.id ?? null}

                    onPick={(picked) =>
                      picked
                        ? insertMention({ kind: "style", id: picked.id, label: picked.name })
                        : editor.current?.remove((m) => m.kind === "style")
                    }
                  />
                  {options && choice ? (
                    <ChoiceBar
                      options={options}
                      choice={choice}
                      onPick={pick}
                      plan={plan}
                      onPlan={setPlan}
                    />
                  ) : null}
                  <ContextUsage
                    sessionId={idRef.current}
                    context={context}
                    busy={busy || sessionBusy}
                  />
                </PromptInputTools>
                <PromptInputSubmit
                  className="shrink-0 rounded-full transition-transform duration-150 active:scale-95"
                  status={sessionBusy && !busy ? "submitted" : chat.status}
                  aria-label={busy || sessionBusy ? t.stop() : t.send()}
                  disabled={
                    !busy && !sessionBusy && (uploading || (!draft.trim() && !attached.length))
                  }
                  onClick={(event) => {
                    if (busy || sessionBusy) {
                      event.preventDefault();
                      void stop();
                    }
                  }}
                />
              </PromptInputFooter>
            </PromptInput>
          </div>
          {artifactId ? (
            <ArtifactPane
              sessionId={idRef.current}
              artifactId={artifactId}
              onClose={() => setArtifactId(null)}
            />
          ) : null}
        </div>
      </AssistantProvider>
    </MentionEnvContext.Provider>
  );
}
