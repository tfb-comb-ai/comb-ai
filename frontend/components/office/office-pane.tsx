"use client";

import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  TriangleAlert,
  FileSpreadsheet,
  FileText,
  Loader2,
  Camera,
  Database,
  MessageSquarePlus,
  NotebookPen,
  Presentation,
  StickyNote,
  X,
} from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Download, History } from "@/components/icons/animated";
import { CardSource } from "@/components/assistant/card-source";
import { NotesPanel } from "@/components/assistant/notes-panel";
import {
  SelectionBar,
  useSelectionBar,
  type BarAction,
} from "@/components/assistant/selection-bar";
import { VersionHistory } from "@/components/assistant/version-history";
import type { FormulaInfo, OfficeEditorHandle } from "@/components/office/editor-types";
import { FormulaNotice } from "@/components/office/formula-notice";
import { PresenceBar } from "@/components/office/presence-bar";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { FileTypeIcon } from "@/components/files/file-type-icon";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useLocale } from "@/i18n/provider";
import { ApiError } from "@/lib/api";
import type { ArtifactDetail } from "@/lib/assistant.gen";
import { latestOf } from "@/lib/assistant/artifacts";
import { addFilesToComposer, addToComposer, sendToChat } from "@/lib/assistant/composer-bus";
import { ev } from "@/lib/assistant/edit-v2-text";
import { NOTE_CONTEXT_LIMIT } from "@/lib/assistant/page-notes";
import { shotFile } from "@/lib/assistant/pick-shot";
import type { NativeQueryRequest } from "@/lib/contracts.gen";
import { fv } from "@/lib/file-view-text";
import { selectionItem, selectionLabel, type OfficeSelection } from "@/lib/office/ai/selection";
import {
  addOfficeNote,
  locateTarget,
  officeNotesMessage,
  sourcesAt,
  updateOfficeNote,
  type OfficeNote,
} from "@/lib/office/notes";
import type { SheetSource } from "@/lib/office/ai/sources";
import { ait } from "@/lib/office/ai/text";
import { t } from "@/lib/assistant/text";
import { saveToDownloadCenter } from "@/lib/download-center";
import { ee, type OfficeEditorControl } from "@/lib/ee";
import { LiveOfficeHeld, liveOffice, registerLiveOffice } from "@/lib/office-live";
import { useOfficeBridge } from "@/lib/office/ai/bridge";
import {
  createOffice,
  fileDetail,
  followFileElsewhere,
  invalidateFile,
  officeContentOf,
  officeFile,
  refetchFile,
  saveOffice,
  syncFile,
} from "@/lib/office/api";
import { MEDIA_TYPES } from "@/lib/office/formats";
import { lossyLabel } from "@/lib/office/labels";
import { effectiveTier, readTier, webOpens, writeTier, type BaseTier } from "@/lib/office/tier";
import { UNCHECKED, webLoss } from "@/lib/office/web-loss";
import {
  followFileEvents,
  isNewer,
  newClientId,
  positionOf,
  reportPosition,
  showTarget,
  type OfficePerson,
} from "@/lib/office/presence";
import { ot } from "@/lib/office/text";
import { confirmDialog } from "@/lib/confirm";
import { cn } from "@/lib/utils";




const OfficeEditor = dynamic(() => import("@/components/office/office-editor"), {
  ssr: false,
  loading: () => <Opening />,
});

const SlidesEditor = dynamic(() => import("@/components/office/slides-editor"), {
  ssr: false,
  loading: () => <Opening />,
});

const CraftEditor = dynamic(() => import("@/components/office/craft-editor"), {
  ssr: false,
  loading: () => <Opening />,
});

const MarkdownEditor = dynamic(() => import("@/components/office/markdown-editor"), {
  ssr: false,
  loading: () => <Opening />,
});

const AUTOSAVE_MS = 1500;
const POSITION_MS = 2000;
const BUSY_RETRY_MS = 3000;

const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;


function Opening({ progress }: { progress?: readonly [number, number] | null }) {
  const [loaded, total] = progress ?? [0, 0];
  return (
    <div
      className="text-muted-foreground flex h-full flex-col items-center justify-center gap-2 text-sm"
      data-slot="office-opening"
    >
      <div className="flex items-center gap-2">
        <Loader2 className="size-4 animate-spin" />
        {total ? ot.downloading(mb(loaded), mb(total)) : ot.loading()}
      </div>
      {total ? (
        <>
          <div className="bg-muted h-1 w-48 overflow-hidden rounded-full">
            <div
              className="bg-primary h-full transition-[width] duration-200"
              style={{ width: `${Math.min(100, (loaded / total) * 100)}%` }}
            />
          </div>
          <p className="text-xs">{ot.downloadOnce()}</p>
        </>
      ) : null}
    </div>
  );
}





const NOTICE_KEY = "shuzi.office.notice-dismissed.v1";
type NoticeItem = { feature: string; where?: string };
const noticeKeys = (
  fileId: string,
  report: { dropped: readonly NoticeItem[]; warnings: readonly NoticeItem[] },
) =>
  [...report.dropped, ...report.warnings].map((d) => {
    let h = 5381;
    for (const ch of d.where ?? d.feature) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
    return `${fileId}:${h.toString(36)}`;
  });
const dismissedNotices = (): string[] => {
  try {
    const list = JSON.parse(localStorage.getItem(NOTICE_KEY) ?? "[]") as unknown;
    return Array.isArray(list) ? list.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
};
const noticeDismissed = (keys: string[]) => {
  const seen = new Set(dismissedNotices());
  return keys.length > 0 && keys.every((key) => seen.has(key));
};
function dismissNotice(keys: string[]) {
  try {
    const list = [...dismissedNotices().filter((v) => !keys.includes(v)), ...keys].slice(-300);
    localStorage.setItem(NOTICE_KEY, JSON.stringify(list));
  } catch {

  }
}

const newEditId = () => `office-${crypto.randomUUID()}`;
type Status = "saved" | "dirty" | "saving" | "failed" | "conflict";









export function OfficePane({
  sessionId,
  artifact,
  admin,
  onClose,
  onOpenArtifact,
}: {




  sessionId: string | null;
  artifact: ArtifactDetail;

  admin: boolean;
  onClose: () => void;

  onOpenArtifact?: (id: string) => void;
}) {
  const { locale } = useLocale();
  const client = useQueryClient();
  const mine = !admin;
  const latest = latestOf(artifact.versions)!;



  const [session, setSession] = useState(() => ({
    version: latest.version,
    sha: officeContentOf(latest.content)?.sha256 ?? null,
    nonce: 0,
  }));
  const [picked, setPicked] = useState<number | null>(null);


  const [tier, setTier] = useState<BaseTier>(() =>
    effectiveTier(readTier(), officeContentOf(latest.content)?.name ?? ""),
  );

  const [held, setHeld] = useState<Uint8Array | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [status, setStatus] = useState<Status>("saved");

  type Item = { feature: string; where?: string };
  const [report, setReport] = useState<{ dropped: Item[]; warnings: Item[] }>({
    dropped: [],
    warnings: [],
  });
  const [acked, setAcked] = useState(false);
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [noticeHidden, setNoticeHidden] = useState(false);

  const [quick, setQuick] = useState<"view" | "loading" | null>(null);

  const [formulas, setFormulas] = useState<FormulaInfo | null>(null);


  const [loss, setLoss] = useState<{ key: string; gate: boolean; features: string[] } | null>(null);
  const [keepHidden, setKeepHidden] = useState(false);
  const [other, setOther] = useState<string | null>(null);



  const [otherSession, setOtherSession] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const handle = useRef<OfficeEditorHandle | null>(null);
  const editId = useRef(newEditId());
  const base = useRef(latest.version);

  const latestSha = officeContentOf(latest.content)?.sha256 ?? null;
  const baseSha = useRef(latestSha);

  const ours = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const running = useRef<Promise<void> | null>(null);
  const again = useRef(false);
  const dirty = useRef(false);
  const conflict = useRef(false);

  const otherControl = useRef<OfficeEditorControl | null>(null);
  const [switching, setSwitching] = useState(false);

  const [clientId] = useState(newClientId);
  const [people, setPeople] = useState<OfficePerson[]>([]);

  const [settled, setSettled] = useState(0);

  const viewing = picked ?? session.version;
  const readOnly = !mine || (picked !== null && (picked !== latest.version || held !== null));
  const shownVersion = artifact.versions.find((v) => v.version === viewing) ?? latest;
  const content = officeContentOf(shownVersion.content);
  const office = !!content && content.format !== "md";

  const web = office && tier === "web";
  const craft = office && tier === "standard";
  const editorKey =
    (picked === null
      ? `live:${session.nonce}${held ? ":mine" : ""}`
      : `pick:${viewing}:${content?.sha256}`) +

    `:${tier}${web && picked === null ? `:${session.version}:${session.sha ?? ""}` : ""}`;
  const lossNow = loss?.key === editorKey ? loss : null;
  const webGate =
    web && (content?.format === "docx" || content?.format === "pptx")
      ?
        (lossNow?.gate ?? true)
      : false;




  const hold = useRef(false);
  hold.current = (web ? webGate : report.dropped.length > 0) && !acked && !readOnly;

  const showNotice = !web && !noticeHidden && report.dropped.length + report.warnings.length > 0;
  const fileSha = picked === null ? (session.sha ?? content?.sha256) : content?.sha256;

  const [progress, setProgress] = useState<readonly [number, number] | null>(null);
  const file = useQuery({
    queryKey: ["assistant", "office-file", artifact.id, fileSha],
    enabled: Boolean(content && !admin),

    queryFn: ({ signal }) => {
      let shown = -1;
      setProgress(null);
      return officeFile(artifact.id, viewing, signal, {
        sha: fileSha,
        size: content?.size,
        onProgress: (loaded, total) => {
          const pct = total ? Math.floor((loaded / total) * 100) : 0;
          if (pct !== shown) {
            shown = pct;
            setProgress([loaded, total]);
          }
        },
      });
    },
    staleTime: Infinity,
    gcTime: 60_000,


    placeholderData: picked === null ? keepPreviousData : undefined,
  });

  const sources = useQuery({
    queryKey: ["assistant", "office-sources", artifact.id, fileSha],
    enabled: Boolean(file.data && !file.isPlaceholderData && content?.format === "xlsx"),
    queryFn: async () => (await import("@/lib/office/ai/sources")).readSources(file.data!),
    staleTime: Infinity,
  });
  const [refreshing, setRefreshing] = useState<string | null>(null);

  const [readyKey, setReadyKey] = useState<string | null>(null);


  useEffect(() => {
    if (latest.version < base.current) return;
    if (latest.version === base.current && latestSha === baseSha.current) return;
    if (ours.current.has(`${latest.version}:${latestSha}`)) return;

    if (running.current) return;
    if (dirty.current) {

      conflict.current = true;
      setStatus("conflict");
      return;
    }
    base.current = latest.version;
    baseSha.current = latestSha;
    setPicked(null);

    setSession((current) => ({ version: latest.version, sha: latestSha, nonce: current.nonce }));
    editId.current = newEditId();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latest.version, latestSha, settled]);



  const detailRef = useRef(artifact);
  detailRef.current = artifact;
  useEffect(() => {
    if (admin) return;
    return followFileEvents(artifact.id, clientId, {
      event: (event) => {
        if (event.people) setPeople(event.people);
        if (
          (event.type === "hello" || event.type === "version") &&
          isNewer(event, detailRef.current)
        )
          void invalidateFile(client, artifact.id);
      },
      state: (connected) => {
        if (!connected) setPeople([]);
      },
    });
  }, [admin, artifact.id, client, clientId]);


  useEffect(() => followFileElsewhere(client, artifact.id), [client, artifact.id]);



  useOfficeBridge({
    sessionId,
    artifactId: artifact.id,
    enabled: mine && Boolean(sessionId),
    run: (command) => {
      if (other) {

        const live = liveOffice(artifact.id)?.show;
        if (!live) throw new Error("这个编辑器里还不能这样指给你看");
        return live({ action: command.action, target: command.target });
      }
      if (picked !== null) throw new Error("正在看旧版本");
      const show = handle.current?.show;
      if (!show) throw new Error("编辑器还没打开");
      return show({ action: command.action, target: command.target });
    },
    onVersion: (version) => {
      if (version > latest.version) void refetchFile(client, artifact.id);
    },
  });

  const save = async (manual: boolean): Promise<void> => {
    if (!handle.current || readOnly || !content || conflict.current) return;
    if (manual && hold.current) {
      const ok = await confirmDialog({
        title: web ? ot.webLossConfirm() : ot.droppedConfirm(),
        description: web
          ? (lossNow?.features ?? []).map(lossyLabel).join("；")
          : report.dropped.map((d) => d.feature).join("；"),
        confirmLabel: ot.droppedSaveAnyway(),
      });
      if (!ok) return;
      hold.current = false;
      setAcked(true);
    }
    if (running.current) {
      again.current = true;
      return running.current;
    }
    if (timer.current) clearTimeout(timer.current);
    const run = (async () => {
      setStatus("saving");
      dirty.current = false;
      try {
        const out = await handle.current!.save();
        const report = {
          dropped: out.report.dropped.slice(0, 100),
          warnings: out.report.warnings.slice(0, 100),
        };
        const detail = await saveOffice(artifact.id, out.bytes, content.name, {
          base_version: base.current,
          base_sha256: baseSha.current,
          edit_id: editId.current,
          lossy: [],
          report,
          saved_as: out.savedAs,
          note: manual ? ot.manualSaveNote() : "",
        });
        adoptOwn(detail);
        if (manual) editId.current = newEditId();
        setStatus(dirty.current ? "dirty" : "saved");
      } catch (error) {
        dirty.current = true;
        if (error instanceof ApiError && error.code === "EDIT_CONFLICT") {
          conflict.current = true;
          setStatus("conflict");
        } else if (error instanceof ApiError && error.code === "SESSION_BUSY") {
          setStatus("dirty");
          toast.info(ot.officeStillGenerating());
          timer.current = setTimeout(() => void save(false), BUSY_RETRY_MS);
        } else {
          setStatus("failed");
          toast.error(ot.saveFailed(), {
            description:
              error instanceof ApiError && error.status === 413
                ? ot.tooBig()
                : error instanceof Error
                  ? error.message
                  : String(error),
          });
        }
      }
    })();
    running.current = run;
    try {
      await run;
    } finally {
      running.current = null;
      setSettled((n) => n + 1);
      if (again.current) {
        again.current = false;
        if (dirty.current) void save(false);
      }
    }
  };

  function adoptOwn(detail: ArtifactDetail) {
    const now = latestOf(detail.versions)!;
    const sha = officeContentOf(now.content)?.sha256 ?? null;
    ours.current.add(`${now.version}:${sha}`);
    base.current = now.version;
    baseSha.current = sha;
    syncFile(client, detail);
  }
  const saveRef = useRef(save);
  saveRef.current = save;

  const onChange = () => {
    if (readOnly) return;
    dirty.current = true;
    setStatus((s) => (s === "conflict" ? s : "dirty"));
    if (timer.current) clearTimeout(timer.current);
    if (hold.current) return;
    timer.current = setTimeout(() => void saveRef.current(false), AUTOSAVE_MS);
  };



  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (dirty.current) void saveRef.current(false);
    },
    [],
  );


  const exportBytes = async () => {
    if (held && picked !== null) return held;
    const out = await handle.current!.save();
    return out.bytes;
  };
  const download = async () => {
    if (!content) return;
    try {
      const bytes = await exportBytes();
      await saveToDownloadCenter(
        new Blob([bytes as BlobPart], { type: MEDIA_TYPES[content.format] }),
        content.name,
        MEDIA_TYPES[content.format],
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const downloadCsv = async () => {
    const csv = handle.current?.csv?.();
    if (csv === null || csv === undefined || !content) return;
    await saveToDownloadCenter(
      csv,
      `${content.name.replace(/\.[^.]+$/, "")}.csv`,
      "text/csv;charset=utf-8",
    );
  };
  const pdf = async () => {
    if (!handle.current) return;
    const html = handle.current.printHtml?.(artifact.title);
    if (!html) return;
    const { printHtml } = await import("@/lib/office/print");
    toast.info(content?.format === "pptx" ? ot.pdfHintSlides() : ot.pdfHint());
    printHtml(html);
  };
  const saveAs = async () => {
    if (!content) return;
    try {
      const bytes = await exportBytes();
      const title = ot.copyTitle(artifact.title).slice(0, 200);
      const ext = content.format;

      const detail = await createOffice(bytes, {
        format: ext,
        name: `${ot.copyTitle(content.name.replace(/\.[^.]+$/, ""))}.${ext}`,
        title,
        lossy: [],
        saved_as: "original",
        note: ot.savedAsNote(artifact.title, viewing),
        ...(sessionId ? { session_id: sessionId } : { space_id: artifact.space_id ?? null }),
      } as never);
      syncFile(client, detail);
      toast.success(ot.savedAsNew(detail.title));

      if (conflict.current) reload();
      onOpenArtifact?.(detail.id);
    } catch (error) {
      toast.error(ot.saveFailed(), {
        description: error instanceof Error ? error.message : String(error),
      });
    }
  };





  const followLatest = () => {
    setPicked(null);
    editId.current = newEditId();
    setSession((current) =>
      current.version === base.current && current.sha === baseSha.current
        ? current
        : { version: base.current, sha: baseSha.current, nonce: current.nonce + 1 },
    );
  };




  const pick = async (version: number) => {
    if (dirty.current) await save(hold.current);
    if (running.current) await running.current;
    if (dirty.current && hold.current) return;
    if (version === base.current && status !== "conflict") followLatest();
    else setPicked(version);
  };

  const reload = () => {
    dirty.current = false;
    conflict.current = false;
    setHeld(null);
    base.current = latest.version;
    baseSha.current = latestSha;
    editId.current = newEditId();
    setPicked(null);
    setStatus("saved");
    setSession((current) => ({
      version: latest.version,
      sha: latestSha,
      nonce: current.nonce + 1,
    }));
  };


  const seeTheirs = async () => {
    try {

      if (picked === null) setHeld((await handle.current!.save()).bytes);
      setPicked(latest.version);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const discardMine = async () => {
    const ok = await confirmDialog({
      title: ot.discardTitle(),
      description: ot.discardHint(),
      confirmLabel: ot.discardMine(),
      destructive: true,
    });
    if (ok) reload();
  };

  const close = async () => {
    if (status === "conflict") {
      const ok = await confirmDialog({
        title: ot.closeLoseTitle(),
        description: ot.closeLoseHint(),
        confirmLabel: ot.closeAnyway(),
        destructive: true,
      });
      if (!ok) return;
    }
    onClose();
  };

  useEffect(() => {
    if (status !== "conflict") return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [status]);


  useEffect(() => {
    if (admin || other || picked !== null) return;
    let last = "";
    const tick = async () => {
      if (document.visibilityState !== "visible" || !handle.current?.selection) return;
      const sel = await Promise.resolve(handle.current.selection()).catch(() => null);
      const position = positionOf(sel ?? null);
      const key = JSON.stringify(position);
      if (key === last) return;
      last = key;
      await reportPosition(artifact.id, { client_id: clientId, position });
    };
    const timer = setInterval(() => void tick(), POSITION_MS);
    return () => clearInterval(timer);
  }, [admin, other, picked, artifact.id, clientId]);


  const jump = (person: OfficePerson) => {
    const target = showTarget(person.position);
    if (!target || picked !== null) return;
    void Promise.resolve(handle.current?.show?.(target)).catch(() => undefined);
  };





  const liveEditor = mine && !other && office;
  useEffect(() => {
    if (!liveEditor) return;
    return registerLiveOffice(artifact.id, {
      tier: tier === "web" ? "web" : "craft",
      flush: async () => {
        if (timer.current) clearTimeout(timer.current);


        if (dirty.current && hold.current) throw new LiveOfficeHeld(ot.webLossBeforeApprove());
        if (dirty.current) await saveRef.current(false);
        if (running.current) await running.current;
        if (conflict.current || dirty.current) throw new Error(ot.saveFailed());
      },
      reload: () => void refetchFile(client, artifact.id),
    });
  }, [artifact.id, liveEditor, tier, client]);






  const refreshSource = async (source: SheetSource) => {
    if (!content || readOnly || !handle.current?.run) return;
    const key = `${source.sheet}!${source.range}`;
    setRefreshing(key);
    try {
      if (dirty.current) await save(false);
      if (conflict.current) return;
      const [{ rerun, planRefresh }, { writeSources }, JSZip] = await Promise.all([
        import("@/lib/office/ai/refresh"),
        import("@/lib/office/ai/sources"),
        import("jszip").then((m) => m.default),
      ]);
      const plan = planRefresh(source, await rerun(source));
      const quoted = /^[\w\u4e00-\u9fff]+$/.test(source.sheet)
        ? source.sheet
        : `'${source.sheet.replace(/'/g, "''")}'`;
      await handle.current.run([
        {
          command: "range.setValues",
          params: { range: `${quoted}!${plan.range}`, values: plan.values, parse: false },
        },
      ]);
      const out = await handle.current.save();

      if (timer.current) clearTimeout(timer.current);
      dirty.current = false;
      const zip = await JSZip.loadAsync(out.bytes);
      const updated: SheetSource = { ...source, range: plan.whole, at: new Date().toISOString() };
      await writeSources(zip, [updated], [source]);
      const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
      const detail = await saveOffice(artifact.id, bytes, content.name, {
        base_version: base.current,
        base_sha256: baseSha.current,
        edit_id: newEditId(),
        lossy: [],
        report: {
          dropped: out.report.dropped.slice(0, 100),
          warnings: out.report.warnings.slice(0, 100),
        },
        saved_as: out.savedAs,
        note: ait.refreshNote(`${source.sheet}!${plan.whole}`),
      });
      adoptOwn(detail);


      client.setQueryData<SheetSource[]>(
        ["assistant", "office-sources", artifact.id, fileSha],
        (list) =>
          list?.map((item) =>
            item.sheet === source.sheet && item.range === source.range ? updated : item,
          ),
      );
      setStatus("saved");
      toast.success(plan.truncated ? ait.refreshedTruncated(plan.rows) : ait.refreshed(plan.rows));
    } catch (error) {
      toast.error(ait.refreshFailed(), {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setRefreshing(null);
    }
  };







  const switchTier = async (id: string) => {
    const target = id === "web" || id === "standard" ? (id as BaseTier) : null;
    if (switching || (target ? !other && target === tier : id === other)) return;
    setSwitching(true);
    try {
      if (target && other) {
        await otherControl.current?.flush();
        if (target !== tier) {
          writeTier(target);
          setTier(target);
          setQuick(null);
        }
        setOther(null);
        await refetchFile(client, artifact.id);
        return;
      }
      if (timer.current) clearTimeout(timer.current);

      if (dirty.current) await save(hold.current);
      if (running.current) await running.current;
      if (conflict.current || dirty.current) return;
      if (target) {
        writeTier(target);
        setTier(target);
        setQuick(null);
        setFormulas(null);

        if (picked === null) {
          editId.current = newEditId();
          setSession((current) => ({
            version: base.current,
            sha: baseSha.current,
            nonce: current.nonce + 1,
          }));
        }
        return;
      }
      setPicked(null);
      setOtherSession(sessionId);
      setOther(id);


      setReadyKey(null);
    } catch (error) {
      toast.error(ot.saveFailed(), {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setSwitching(false);
    }
  };





  const openStandardInstead = async () => {
    if (dirty.current) {
      const ok = await confirmDialog({
        title: ot.webLossSwitchTitle(),
        description: ot.webLossSwitchHint(),
        confirmLabel: ot.webLossSwitchOk(),
        destructive: true,
      });
      if (!ok) return;
      if (timer.current) clearTimeout(timer.current);
      dirty.current = false;
      setStatus("saved");
    }
    await switchTier("standard");
  };


  const downloadLatest = async () => {
    if (!content) return;
    try {
      await otherControl.current?.flush();
      const detail = await fileDetail(artifact.id);
      syncFile(client, detail);
      const now = latestOf(detail.versions)!;
      const bytes = await officeFile(artifact.id, now.version);
      const name = officeContentOf(now.content)?.name ?? content.name;
      await saveToDownloadCenter(
        new Blob([bytes as BlobPart], { type: MEDIA_TYPES[content.format] }),
        name,
        MEDIA_TYPES[content.format],
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };


  const addSelection = async () => {
    const sel = await handle.current?.selection?.();
    if (!sel) {
      toast.info(ait.selectFirst());
      return;
    }
    const item = selectionItem({ id: artifact.id, version: viewing, title: artifact.title }, sel);
    if (!addToComposer([item])) toast.info(ait.noComposer());
  };


  const [notes, setNotes] = useState<OfficeNote[]>([]);
  const [notesOpen, setNotesOpen] = useState(false);
  const noteSeq = useRef(0);

  const [sourceOpen, setSourceOpen] = useState<SheetSource | null>(null);
  const addNote = (sel: OfficeSelection) => {
    const out = addOfficeNote(notes, sel, () => ++noteSeq.current);
    if (out.id === null) toast.info(ev.notesFull());
    setNotes(out.notes);
    setNotesOpen(true);
    setSourceOpen(null);
  };
  const sendNotes = () => {
    const items = notes
      .slice(0, NOTE_CONTEXT_LIMIT)
      .map((note) =>
        selectionItem({ id: artifact.id, version: viewing, title: artifact.title }, note.sel),
      );
    if (!sendToChat(officeNotesMessage(notes, ot.officeNotesHeader()), items)) {
      toast.info(t.stillGenerating());
      return;
    }
    setNotes([]);
    setNotesOpen(false);
  };
  const locate = (sel: OfficeSelection) => {
    const target = locateTarget(sel);
    if (target && picked === null)
      void Promise.resolve(handle.current?.show?.(target)).catch(() => undefined);
  };

  const shotToChat = async (sel: OfficeSelection) => {
    const item = selectionItem({ id: artifact.id, version: viewing, title: artifact.title }, sel);
    const image = await handle.current?.screenshot?.().catch(() => null);
    const file = image ? await shotFile(image, selectionLabel(sel)) : null;
    if (!file) toast.warning(ev.shotFailed());
    if (!addToComposer([item]) || (file && !addFilesToComposer([file])))
      toast.info(fv.openChatFirst());
  };
  const barSel = useRef<OfficeSelection | null>(null);
  const barActions = (): BarAction[] => {
    const sel = barSel.current;
    if (!sel) return [];
    const actions: BarAction[] = [
      {
        id: "note",
        label: ev.addNote(),
        icon: <StickyNote className="size-3.5" />,
        run: () => addNote(sel),
      },
    ];
    if (craft)
      actions.push({
        id: "shot",
        label: ot.shotToChat(),
        icon: <Camera className="size-3.5" />,
        run: () => void shotToChat(sel),
      });
    const hit = sourcesAt(sources.data ?? [], sel).find((source) => source.request);
    if (hit)
      actions.push({
        id: "source",
        label: t.cardSource(),
        icon: <Database className="size-3.5" />,
        run: () => {
          setSourceOpen(hit);
          setNotesOpen(false);
        },
      });
    return actions;
  };



  const editorBox = useRef<HTMLDivElement>(null);
  const bar = useSelectionBar(
    editorBox,
    async () => {
      const sel = await handle.current?.selection?.();
      if (!sel || (sel.format === "pptx" && !sel.elements.length)) return null;
      if (sel.format !== "xlsx" && !sel.text.trim()) return null;
      barSel.current = sel;
      const item = selectionItem({ id: artifact.id, version: viewing, title: artifact.title }, sel);
      return { items: [item], text: sel.text };
    },
    ({ moved, clicks }) => (content?.format === "pptx" ? !moved : moved || clicks >= 2),
    mine && !admin && Boolean(content) && !other,
  );

  const others = ee.officeEditors.filter((slot) => slot.useVisible());
  const otherSlot = others.find((slot) => slot.id === other);
  const Other = otherSlot?.Component;

  const inOther = Boolean(Other);


  const tiers = office
    ? [
        ...(webOpens(content.name) ? [{ id: "web", label: ot.webTier() }] : []),
        { id: "standard", label: ot.standardTier() },
        ...others.map((slot) => ({ id: slot.id, label: slot.label() })),
      ]
    : [];
  const activeTier = other ?? tier;
  const canSwitch = mine && tiers.length > 1;
  const Icon =
    content?.format === "docx"
      ? FileText
      : content?.format === "pptx"
        ? Presentation
        : FileSpreadsheet;
  const Editor = !office
    ? MarkdownEditor
    : web
      ? content.format === "pptx"
        ? SlidesEditor
        : OfficeEditor
      : CraftEditor;




  const editorBytes =
    picked === null && held
      ? held
      : office && file.isPlaceholderData && (web || readyKey !== editorKey)
        ? null
        : (file.data ?? null);

  return (
    <section
      className="flex h-full min-h-0 flex-col rounded-md border"
      data-slot="artifact-pane"
      data-office={content?.format}
      data-tier={office ? activeTier : undefined}
      data-status={status}
    >


      <header className="flex items-center gap-2 border-b px-3 py-1">
        <FileTypeIcon
          name={content?.format ?? ""}
          fallback={Icon}
          className="text-muted-foreground"
        />
        <div className="text-muted-foreground flex min-w-0 flex-1 items-center gap-1.5 text-xs">
          <span
            className="text-foreground min-w-0 truncate text-sm font-medium"
            title={content?.name}
            data-slot="office-title"
          >
            {artifact.title}
          </span>
          {canSwitch ? (
            <span
              role="radiogroup"
              aria-label={ot.tierSwitch()}
              className="inline-flex shrink-0 overflow-hidden rounded border"
              data-slot="office-tier-switch"
            >
              {tiers.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={activeTier === item.id}
                  disabled={switching}
                  data-tier={item.id}
                  className={cn(
                    "h-4 px-1.5 text-[10px] leading-4 transition-colors",
                    activeTier === item.id
                      ? "bg-secondary text-secondary-foreground font-medium"
                      : "hover:bg-muted",
                  )}
                  onClick={() => void switchTier(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </span>
          ) : office ? (

            <Badge variant="secondary" className="h-4 px-1 text-[10px]" data-slot="office-tier">
              {tiers.find((item) => item.id === activeTier)?.label ?? ot.standardTier()}
            </Badge>
          ) : null}
          {mine && !readOnly && !inOther ? (
            <span
              className={cn(
                "shrink-0",
                (status === "failed" || status === "conflict") && "text-destructive",
              )}
              data-slot="office-status"
            >
              ·{" "}
              {status === "saving"
                ? ot.saving()
                : status === "dirty"
                  ? ot.unsaved()
                  : status === "saved"
                    ? ot.saved()
                    : ot.saveFailed()}
            </span>
          ) : null}
        </div>
        <PresenceBar people={people} onJump={jump} />
        {switching ? <Loader2 className="text-muted-foreground size-4 animate-spin" /> : null}
        {inOther ? null : (
          <>
            {mine && !readOnly ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                disabled={status === "saving" || status === "conflict"}
                data-action="office-save"
                onClick={() => void save(true)}
              >
                {ot.save()}
              </Button>
            ) : null}
          </>
        )}
        {!admin && inOther ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={t.download()}
            title={ot.downloadFile(content?.format ?? "")}
            data-action="office-download-file"
            onClick={() => void downloadLatest()}
          >
            <Download className="size-4" />
          </Button>
        ) : null}
        {!admin && !inOther ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7"
                aria-label={t.download()}
                title={t.download()}
                data-action="office-download"
              >
                <Download className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem data-action="office-download-file" onSelect={() => void download()}>
                {ot.downloadFile(content?.format ?? "")}
              </DropdownMenuItem>


              {web && content?.format === "xlsx" ? (
                <DropdownMenuItem
                  data-action="office-download-csv"
                  onSelect={() => void downloadCsv()}
                >
                  {ot.exportCsv()}
                </DropdownMenuItem>
              ) : null}
              {!craft ? (
                <DropdownMenuItem data-action="office-pdf" onSelect={() => void pdf()}>
                  {ot.exportPdf()}
                </DropdownMenuItem>
              ) : null}
              {mine ? (
                <DropdownMenuItem data-action="office-save-as" onSelect={() => void saveAs()}>
                  {ot.saveAs()}
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        {mine && file.data && !inOther ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={ait.addToChat()}
            title={ait.addToChatHint()}
            data-action="office-add-to-chat"

            onMouseDown={(event) => event.preventDefault()}
            onClick={() => void addSelection()}
          >
            <MessageSquarePlus className="size-4" />
          </Button>
        ) : null}
        {mine && !inOther && (notes.length || notesOpen) ? (
          <Button
            type="button"
            variant={notesOpen ? "secondary" : "ghost"}
            size="sm"
            className="h-7 gap-1 px-2 text-xs"
            aria-pressed={notesOpen}
            title={ev.notes()}
            data-tool="office-notes"
            onClick={() => setNotesOpen((open) => !open)}
          >
            <NotebookPen className="size-4" />
            <span className="tabular-nums">{notes.length}</span>
          </Button>
        ) : null}
        {!inOther ? (
          <Button
            type="button"
            variant={historyOpen ? "secondary" : "ghost"}
            size="icon"
            className="size-7"
            aria-label={t.versionHistory()}
            aria-pressed={historyOpen}
            title={t.versionHistory()}
            data-tool="history"
            onClick={() => setHistoryOpen((open) => !open)}
          >
            <History className="size-4" />
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7"
          aria-label={t.close()}
          title={t.close()}
          onClick={() => void close()}
        >
          <X className="size-4" />
        </Button>
      </header>
      {!inOther && (quick || showNotice) ? (


        <div
          className={cn(
            "flex h-8 shrink-0 items-center gap-1.5 border-b px-2 text-xs",
            showNotice && report.dropped.length
              ? "bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
              : "bg-muted/40",
          )}
          data-slot="office-lossy"
        >
          {quick ? (
            <>
              <Badge
                variant="secondary"
                className="h-5 shrink-0 px-1.5"
                title={ot.quickView()}
                data-slot="craft-quick"
              >
                {ot.quickLabel()}
              </Badge>
              {quick === "view" && !readOnly ? (
                <Button
                  type="button"
                  size="xs"
                  className="shrink-0"
                  data-action="craft-quick-edit"
                  title={ot.quickView()}
                  onClick={() => void handle.current?.edit?.()}
                >
                  {ot.quickEdit()}
                </Button>
              ) : null}
            </>
          ) : null}
          {showNotice ? (
            <>
              <Popover open={noticeOpen} onOpenChange={setNoticeOpen}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="hover:bg-foreground/5 flex min-w-0 items-center gap-1 rounded px-1 py-0.5"
                    data-action="office-notice-toggle"
                  >
                    <TriangleAlert className="size-3.5 shrink-0" />
                    <span className="truncate">
                      {ot.noticeShort(report.dropped.length + report.warnings.length)}
                    </span>
                    <ChevronDown className="size-3 shrink-0" />
                  </button>
                </PopoverTrigger>
                <PopoverContent
                  align="start"
                  collisionPadding={8}
                  className="w-96 max-w-[calc(100vw-16px)] space-y-2 text-xs"
                  data-slot="office-notice-details"
                >
                  {report.dropped.length ? (
                    <div data-slot="office-dropped" data-held={hold.current}>
                      <p>
                        {ot.droppedTitle(report.dropped.map((d) => d.feature).join("；"))}{" "}
                        {ot.droppedHint()}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        {hold.current ? (
                          <Button
                            type="button"
                            size="xs"
                            data-action="office-dropped-ack"
                            onClick={() => {
                              hold.current = false;
                              setAcked(true);
                              if (dirty.current) void save(false);
                            }}
                          >
                            {ot.droppedAck()}
                          </Button>
                        ) : null}
                        {mine
                          ? others.map((slot) => (
                              <Button
                                key={slot.id}
                                type="button"
                                size="xs"
                                variant="outline"
                                data-action="office-open-other"
                                data-tier={slot.id}
                                disabled={switching}
                                onClick={() => void switchTier(slot.id)}
                              >
                                {ot.openWith(slot.label())}
                              </Button>
                            ))
                          : null}
                      </div>
                    </div>
                  ) : null}
                  {report.warnings.map((w) => (
                    <div key={w.feature} className="mt-0.5" data-slot="office-note">
                      {ot.craftNote(w.feature)}
                    </div>
                  ))}
                  {report.dropped.length || report.warnings.length ? (
                    <details className="mt-0.5">
                      <summary className="cursor-pointer">{ot.droppedRaw()}</summary>
                      <ul className="list-disc pl-5 font-mono">
                        {[...report.dropped, ...report.warnings].map((d) => (
                          <li key={d.where ?? d.feature}>{d.where ?? d.feature}</li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                </PopoverContent>
              </Popover>
              {hold.current ? (
                <Badge
                  variant="outline"
                  className="h-5 shrink-0 cursor-pointer border-amber-400 px-1.5 text-amber-800 dark:text-amber-200"
                  data-slot="office-autosave-paused"
                  role="button"
                  tabIndex={0}
                  onClick={() => setNoticeOpen(true)}
                >
                  {ot.autosavePaused()}
                </Badge>
              ) : null}
            </>
          ) : null}
          <span className="flex-1" />
          {showNotice ? (
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              title={ot.noticeDismiss()}
              aria-label={ot.noticeDismiss()}
              data-action="office-notice-dismiss"
              onClick={() => {

                hold.current = false;
                setAcked(true);
                setNoticeHidden(true);
                setNoticeOpen(false);
                dismissNotice(noticeKeys(artifact.id, report));
                if (dirty.current) void save(false);
              }}
            >
              <X />
            </Button>
          ) : null}
        </div>
      ) : null}
      {web && !inOther && !readOnly && mine && lossNow?.features.length ? (
        lossNow.gate ? (

          hold.current ? (
            <div
              className="flex flex-wrap items-center gap-2 border-b bg-amber-50 px-3 py-1.5 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
              data-slot="web-loss"
              data-gate="true"
            >
              <TriangleAlert className="size-3.5 shrink-0" />
              <span className="min-w-0 flex-1">
                {lossNow.features.includes(UNCHECKED) && lossNow.features.length === 1
                  ? ot.webLossUnchecked()
                  : ot.webLossTitle(lossNow.features.map(lossyLabel).join("、"))}
              </span>
              <Button
                type="button"
                size="xs"
                data-action="web-loss-standard"
                disabled={switching}
                onClick={() => void openStandardInstead()}
              >
                {ot.webLossStandard()}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                data-action="web-loss-continue"
                onClick={() => {
                  hold.current = false;
                  setAcked(true);
                  if (dirty.current) void save(false);
                }}
              >
                {ot.webLossContinue()}
              </Button>
            </div>
          ) : null
        ) : keepHidden ? null : (

          <div
            className="bg-muted/40 flex h-8 shrink-0 items-center gap-1.5 border-b px-3 text-xs"
            data-slot="web-loss"
            data-gate="false"
          >
            <span className="min-w-0 flex-1 truncate">
              {ot.webKeepHint(lossNow.features.map(lossyLabel).join("、"))}
            </span>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={t.close()}
              title={t.close()}
              onClick={() => setKeepHidden(true)}
            >
              <X />
            </Button>
          </div>
        )
      ) : null}
      {web && formulas && content?.format === "xlsx" ? <FormulaNotice info={formulas} /> : null}
      {sources.data?.length && mine && !inOther ? (
        <div
          className="bg-muted/30 flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1.5 text-xs"
          data-slot="office-sources"
        >
          <span className="text-muted-foreground">{ait.sourcesTitle()}</span>
          {sources.data.map((source) => {
            const key = `${source.sheet}!${source.range}`;
            return (
              <span key={key} className="flex items-center gap-1" data-source={key}>
                <code>{key}</code>
                <span className="text-muted-foreground">
                  {ait.sourceAsOf(new Date(source.at).toLocaleString(locale))}
                </span>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={readOnly || !source.request || refreshing !== null}
                  title={source.request ? ait.refreshHint() : ait.refreshNoRequest()}
                  data-action="office-refresh"
                  onClick={() => void refreshSource(source)}
                >
                  {refreshing === key ? <Loader2 className="size-3 animate-spin" /> : null}
                  {ait.refresh()}
                </Button>
              </span>
            );
          })}
        </div>
      ) : null}
      {status === "conflict" && !inOther ? (
        <div
          className="text-destructive flex flex-wrap items-center gap-2 border-b px-3 py-1.5 text-xs"
          data-slot="office-conflict"
          data-viewing={held && picked !== null ? "theirs" : "mine"}
        >
          <span className="min-w-0 flex-1">
            {held && picked !== null ? ot.viewingTheirs(picked) : ot.conflictKept()}
          </span>
          <Button
            type="button"
            size="xs"
            variant="outline"
            data-action="office-conflict-copy"
            onClick={() => void saveAs()}
          >
            {ot.keepMine()}
          </Button>
          {held && picked !== null ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              data-action="office-conflict-mine"
              onClick={() => setPicked(null)}
            >
              {ot.backToMine()}
            </Button>
          ) : (
            <Button
              type="button"
              size="xs"
              variant="outline"
              data-action="office-conflict-theirs"
              onClick={() => void seeTheirs()}
            >
              {ot.seeTheirs()}
            </Button>
          )}
          <Button
            type="button"
            size="xs"
            variant="outline"
            data-action="office-conflict-discard"
            onClick={() => void discardMine()}
          >
            {ot.discardMine()}
          </Button>
        </div>
      ) : null}
      {mine && readOnly && !inOther && status !== "conflict" ? (
        <div
          className="bg-muted/40 flex items-center gap-2 border-b px-3 py-1.5 text-xs"
          data-slot="office-readonly"
        >
          <span className="min-w-0 flex-1">{ot.readOnlyVersion(viewing)}</span>
          <Button type="button" size="xs" variant="outline" onClick={followLatest}>
            {ot.backToLatest()}
          </Button>
        </div>
      ) : null}
      <div className="flex min-h-0 flex-1">
        <div ref={editorBox} className="relative min-h-0 min-w-0 flex-1">
          {bar.selection ? (
            <SelectionBar
              selection={bar.selection}
              editable={!readOnly}
              sheet={content?.format === "xlsx"}
              onClose={bar.close}
              actions={barActions()}
            />
          ) : null}
          {admin ? (
            <p className="text-muted-foreground p-3 text-sm">{ot.adminNoEditor()}</p>
          ) : Other && content && content.format !== "md" ? (
            <Other
              sessionId={otherSession}
              artifactId={artifact.id}
              version={latest.version}
              format={content.format}
              control={otherControl}
              onClose={() => void switchTier(tier)}
            />
          ) : failed ? (
            <p className="text-destructive p-3 text-sm">{ot.openFailed(failed)}</p>
          ) : file.isError ? (
            <p className="text-destructive p-3 text-sm">{ot.openFailed(String(file.error))}</p>
          ) : content && (file.data || content.format !== "md") ? (


            <>
              <Editor

                key={editorKey}
                format={content.format}
                bytes={editorBytes}
                revision={
                  file.isPlaceholderData ? undefined : `${session.version}:${session.sha ?? ""}`
                }
                name={content.name}
                readOnly={readOnly}
                locale={locale}
                handle={handle}
                onChange={onChange}
                onReady={(r) => {
                  setReadyKey(editorKey);
                  setFailed(null);
                  setReport({ dropped: [...r.dropped], warnings: [...r.warnings] });
                  if (web) {

                    const key = editorKey;
                    const format = content.format;
                    const opened = editorBytes;
                    setAcked(false);
                    setNoticeHidden(true);
                    setNoticeOpen(false);
                    setKeepHidden(false);
                    void (async () => {
                      const { scanLossy } = await import("@/lib/office/lossy-scan");

                      const hits = opened ? await scanLossy(opened).catch(() => null) : [];
                      const out = webLoss(format, hits, r);
                      setLoss({ key, ...out });

                      if (!out.gate && dirty.current && !conflict.current) {
                        if (timer.current) clearTimeout(timer.current);
                        timer.current = setTimeout(() => void saveRef.current(false), AUTOSAVE_MS);
                      }
                    })();
                    return;
                  }

                  const hidden = noticeDismissed(noticeKeys(artifact.id, r));
                  setNoticeHidden(hidden);
                  setAcked(hidden);
                  setNoticeOpen(false);
                }}
                onError={(error) => setFailed(error.message)}
                onQuick={setQuick}
                onFormulas={setFormulas}
              />
              {readyKey !== editorKey ? (
                <div className="bg-background absolute inset-0 z-10">
                  <Opening progress={file.data ? null : progress} />
                </div>
              ) : null}
            </>
          ) : (
            <Opening progress={progress} />
          )}
        </div>
        {notesOpen && mine && !inOther ? (
          <NotesPanel
            notes={notes}
            canSend
            hint={ot.officeNotesHint()}
            look={(note) => ({ label: selectionLabel(note.sel), text: note.sel.text })}
            onLocate={(note) => locate(note.sel)}
            onText={(id, text) => setNotes((all) => updateOfficeNote(all, id, text))}
            onRemove={(id) => setNotes((all) => all.filter((note) => note.id !== id))}
            onClear={() => setNotes([])}
            onSend={sendNotes}
            onClose={() => setNotesOpen(false)}
          />
        ) : null}
        {sourceOpen && !inOther ? (
          <CardSource
            card={{ id: sourceOpen.query_id, title: `${sourceOpen.sheet}!${sourceOpen.range}` }}
            entries={[]}
            declared={sourceOpen.request as unknown as NativeQueryRequest}
            onClose={() => setSourceOpen(null)}
          />
        ) : null}
        {historyOpen && !inOther ? (
          <VersionHistory
            sessionId={sessionId}
            artifact={{ id: artifact.id, kind: artifact.kind, versions: artifact.versions }}
            shown={viewing}
            readOnly={!mine}
            onPreview={(version) => void pick(version)}
            onRolledBack={() => {

              if (timer.current) clearTimeout(timer.current);
              dirty.current = false;
              setStatus("saved");
              setPicked(null);
            }}
            onClose={() => setHistoryOpen(false)}
          />
        ) : null}
      </div>
    </section>
  );
}
