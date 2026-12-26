"use client";

import dynamic from "next/dynamic";
import { Columns2, Eye, FileCode2, FileWarning, MessageSquarePlus, SquarePen } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import type { CodeSelection } from "@/components/code/code-reader";
import { Download } from "@/components/icons/animated";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { svgDataUrl } from "@/lib/assistant/sanitize";
import { formatBytes } from "@/lib/format";
import { fv } from "@/lib/file-view-text";
import type { LinkTarget } from "@/lib/markdown/pipeline";
import { splitFrontmatter } from "@/lib/markdown/pipeline";
import { blockForLine, selectionLines, topVisibleLine } from "@/lib/markdown/preview-selection";
import { buildToc, flattenToc } from "@/lib/markdown/toc";
import { viewerFor, type Viewer } from "@/lib/file-viewer";
import { sliceLines } from "@/lib/selection-copy";


const CodeReader = dynamic(() => import("@/components/code/code-reader"), {
  ssr: false,
  loading: () => <Skeleton className="m-4 h-64" />,
});
const MarkdownView = dynamic(() => import("@/components/markdown/markdown-view"), {
  ssr: false,
  loading: () => <Skeleton className="m-4 h-64" />,
});
const PdfView = dynamic(() => import("./pdf-view").then((m) => m.PdfView), {
  ssr: false,
  loading: () => <Skeleton className="m-4 h-96" />,
});

export type FileViewerProps = {
  name: string;
  size?: number | null;
  mediaType?: string | null;

  text?: string | null;

  binary?: boolean;

  loadBlob?: () => Promise<Blob>;

  path?: string | null;
  onOpenRepo?: (target: Extract<LinkTarget, { kind: "repo" }>) => void;
  loadImage?: (path: string) => Promise<string | null>;

  onAddToChat?: (selection: CodeSelection) => void;
  linkFor?: (line: number, end?: number) => string;

  line?: number | null;

  onOpenOffice?: () => void;
  onDownload?: () => void;

  label?: string;




  htmlPreview?: (text: string) => ReactNode;
};


function HtmlFile({ text, props, label }: { text: string; props: FileViewerProps; label: string }) {
  const [mode, setMode] = useState<"preview" | "source">("preview");
  return (
    <div className="flex h-full min-h-0 flex-col" data-slot="file-html" data-mode={mode}>
      <div className="flex items-center gap-0.5 border-b px-2 py-1" role="group">
        {(["preview", "source"] as const).map((value) => (
          <Button
            key={value}
            type="button"
            size="sm"
            variant={mode === value ? "secondary" : "ghost"}
            aria-pressed={mode === value}
            data-mode-option={value}
            className="h-7 text-xs"
            onClick={() => setMode(value)}
          >
            {value === "preview" ? (
              <Eye className="size-3.5" />
            ) : (
              <FileCode2 className="size-3.5" />
            )}
            {value === "preview" ? fv.preview() : fv.source()}
          </Button>
        ))}
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        {mode === "preview" ? (
          props.htmlPreview!(text)
        ) : (
          <CodeReader
            path={label}
            text={text}
            plain={false}
            onAddToChat={props.onAddToChat}
            linkFor={props.linkFor}
            line={props.line}
          />
        )}
      </div>
    </div>
  );
}

type MarkdownMode = "preview" | "source" | "split";

function Notice({
  icon,
  children,
  action,
}: {
  icon: ReactNode;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="text-muted-foreground flex flex-col items-center gap-3 p-10 text-center text-sm">
      {icon}
      <div>{children}</div>
      {action}
    </div>
  );
}

function ImageBlob({ load, name }: { load: () => Promise<Blob>; name: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let url: string | null = null;
    let alive = true;
    void load().then((blob) => {
      if (!alive) return;
      url = URL.createObjectURL(blob);
      setSrc(url);
    });
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [load]);
  if (!src) return <Skeleton className="m-4 h-64" />;

  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={name} className="mx-auto max-h-full max-w-full rounded-lg border" />;
}


function MarkdownFile({
  text,
  label,
  viewer,
  props,
}: {
  text: string;
  label: string;
  viewer: Viewer;
  props: FileViewerProps;
}) {
  const [mode, setMode] = useState<MarkdownMode>(props.line ? "source" : "preview");
  const { meta, body } = useMemo(() => splitFrontmatter(text), [text]);
  const toc = useMemo(() => flattenToc(buildToc(body, 3)), [body]);
  const previewRoot = useRef<HTMLDivElement>(null);
  const previewScroller = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<[number, number] | null>(null);
  const [sourceLine, setSourceLine] = useState<number | null>(null);
  const driving = useRef<"source" | "preview" | null>(null);
  const release = useRef<ReturnType<typeof setTimeout> | null>(null);
  const drive = (who: "source" | "preview") => {
    driving.current = who;
    if (release.current) clearTimeout(release.current);
    release.current = setTimeout(() => (driving.current = null), 150);
  };

  const onPreviewScroll = () => {
    if (mode !== "split" || driving.current === "source") return;
    const root = previewRoot.current;
    const scroller = previewScroller.current;
    if (!root || !scroller) return;
    const line = topVisibleLine(root, scroller);
    if (line) {
      drive("preview");
      setSourceLine(line);
    }
  };
  const onSourceTop = useCallback(
    (line: number) => {
      if (mode !== "split" || driving.current === "preview") return;
      const root = previewRoot.current;
      const scroller = previewScroller.current;
      const block = root && blockForLine(root, line);
      if (!block || !scroller) return;
      drive("source");
      scroller.scrollTop +=
        block.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    },
    [mode],
  );

  const onMouseUp = () => {
    if (!props.onAddToChat) return;
    setPicked(selectionLines(window.getSelection(), previewRoot.current));
  };

  const preview = (
    <div
      ref={previewScroller}
      onScroll={onPreviewScroll}
      className="relative min-h-0 flex-1 overflow-auto px-6 py-4"
      data-slot="markdown-preview"
    >
      {meta !== null ? (
        <details
          className="bg-muted/40 mb-4 rounded-md border px-3 py-2 text-xs"
          data-slot="markdown-frontmatter"
        >
          <summary className="cursor-pointer font-medium">{fv.fileProperties()}</summary>
          <pre className="mt-2 font-mono whitespace-pre-wrap">{meta}</pre>
        </details>
      ) : null}
      <div ref={previewRoot} onMouseUp={onMouseUp}>
        <MarkdownView
          text={body}
          path={props.path ?? null}
          onOpenRepo={props.onOpenRepo}
          loadImage={props.loadImage}
        />
      </div>
      {picked && props.onAddToChat ? (
        <div className="bg-popover sticky bottom-2 z-10 ml-auto flex w-fit items-center gap-1 rounded-md border p-0.5 shadow-sm">
          <span className="text-muted-foreground px-1.5 font-mono text-[11px]">
            {label}:{picked[0] === picked[1] ? picked[0] : `${picked[0]}-${picked[1]}`}
          </span>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 text-xs"
            data-action="markdown-add-to-chat"
            onClick={() => {
              props.onAddToChat?.({ lines: picked, text: sliceLines(text, picked) });
              setPicked(null);
              window.getSelection()?.removeAllRanges();
            }}
          >
            <MessageSquarePlus className="size-3.5" />
            {fv.addToChat()}
          </Button>
        </div>
      ) : null}
    </div>
  );
  const source = (
    <CodeReader
      path={label}
      text={text}
      plain={viewer.plain}
      onAddToChat={props.onAddToChat}
      linkFor={props.linkFor}
      line={props.line}
      scrollLine={mode === "split" ? sourceLine : null}
      onTopLine={mode === "split" ? onSourceTop : undefined}
    />
  );
  return (
    <div className="flex h-full min-h-0 flex-col" data-slot="file-markdown" data-mode={mode}>
      <div className="flex items-center gap-2 border-b px-2 py-1">
        <div className="flex items-center gap-0.5" role="group" aria-label={fv.markdownMode()}>
          {(
            [
              ["preview", <Eye key="i" className="size-3.5" />, fv.preview()],
              ["source", <FileCode2 key="i" className="size-3.5" />, fv.source()],
              ["split", <Columns2 key="i" className="size-3.5" />, fv.split()],
            ] as const
          ).map(([value, icon, text]) => (
            <Button
              key={value}
              type="button"
              size="sm"
              variant={mode === value ? "secondary" : "ghost"}
              aria-pressed={mode === value}
              data-mode-option={value}
              className={value === "split" ? "hidden h-7 text-xs md:inline-flex" : "h-7 text-xs"}
              onClick={() => setMode(value)}
            >
              {icon}
              {text}
            </Button>
          ))}
        </div>
        <span className="flex-1" />
        {mode !== "source" && toc.length > 1 ? (
          <select
            className="bg-background max-w-48 rounded border px-1 py-0.5 text-xs"
            aria-label={fv.toc()}
            data-slot="markdown-toc"
            value=""
            onChange={(event) => {
              const id = event.target.value;
              const el = previewRoot.current?.querySelector<HTMLElement>(
                `[id="${CSS.escape(id)}"]`,
              );
              el?.scrollIntoView({ block: "start" });
            }}
          >
            <option value="">{fv.toc()}</option>
            {toc.map((item) => (
              <option key={item.id} value={item.id}>
                {" ".repeat((item.level - 1) * 2)}
                {item.title}
              </option>
            ))}
          </select>
        ) : null}
      </div>
      <div className="flex min-h-0 flex-1">
        {mode === "source" ? (
          source
        ) : mode === "preview" ? (
          preview
        ) : (
          <>
            <div className="flex min-h-0 w-1/2 flex-col border-r">{source}</div>
            <div className="flex min-h-0 w-1/2 flex-col">{preview}</div>
          </>
        )}
      </div>
    </div>
  );
}





export function FileViewer(props: FileViewerProps) {
  const head = typeof props.text === "string" ? props.text.slice(0, 8192) : null;
  const viewer = viewerFor({
    name: props.name,
    size: props.size,
    mediaType: props.mediaType,
    head,
  });
  const label = props.label ?? props.name;
  const download = props.onDownload ? (
    <Button size="sm" variant="outline" onClick={props.onDownload}>
      <Download /> {fv.download()}
    </Button>
  ) : null;

  if (viewer.kind === "office")
    return (
      <Notice
        icon={<SquarePen className="size-8" />}
        action={
          <div className="flex gap-2">
            {props.onOpenOffice ? (
              <Button size="sm" data-action="file-open-office" onClick={props.onOpenOffice}>
                <SquarePen /> {fv.openInOffice()}
              </Button>
            ) : null}
            {download}
          </div>
        }
      >
        {fv.officeHint()}
      </Notice>
    );
  if (viewer.kind === "image" && props.loadBlob)
    return (
      <div className="h-full overflow-auto p-4">
        <ImageBlob load={props.loadBlob} name={props.name} />
      </div>
    );
  if (viewer.kind === "pdf" && props.loadBlob)
    return <PdfView load={props.loadBlob} name={props.name} />;
  if (viewer.kind === "too-large")
    return (
      <Notice icon={<FileWarning className="size-8" />} action={download}>
        {fv.tooLarge(formatBytes(props.size ?? 0))}
      </Notice>
    );
  if (props.binary)
    return (
      <Notice icon={<FileWarning className="size-8" />} action={download}>
        {fv.binaryFile()}
      </Notice>
    );
  if (props.text === undefined) return <Skeleton className="m-4 h-64" />;
  if (props.text === null || viewer.kind === "binary")
    return (
      <Notice icon={<FileWarning className="size-8" />} action={download}>
        {viewer.kind === "binary" ? fv.binaryFile() : fv.noPreview()}
      </Notice>
    );
  if (viewer.kind === "svg") {
    const url = svgDataUrl(props.text);
    return url ? (
      <div className="h-full overflow-auto p-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt={props.name} className="mx-auto max-w-full" />
      </div>
    ) : (
      <Notice icon={<FileWarning className="size-8" />}>{fv.noPreview()}</Notice>
    );
  }
  if (viewer.kind === "markdown")
    return <MarkdownFile text={props.text} label={label} viewer={viewer} props={props} />;
  if (viewer.kind === "html" && props.htmlPreview && !viewer.plain)
    return <HtmlFile text={props.text} props={props} label={label} />;
  return (
    <CodeReader
      path={label}
      text={props.text}
      plain={viewer.plain}
      onAddToChat={props.onAddToChat}
      linkFor={props.linkFor}
      line={props.line}
    />
  );
}
