"use client";

import "katex/dist/katex.min.css";

import { ImageOff } from "lucide-react";
import {
  Children,
  isValidElement,
  useEffect,
  useMemo,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import type { PluggableList } from "unified";

import { CodeView } from "@/components/assistant/blocks/code-view";
import { MermaidView } from "@/components/assistant/blocks/mermaid-view";
import { readCalloutKind, type CalloutKind } from "@/lib/markdown/github-callouts";
import {
  REHYPE_PLUGINS,
  REMARK_PLUGINS,
  hasMath,
  imageSource,
  resolveLink,
  type LinkTarget,
} from "@/lib/markdown/pipeline";
import { fv } from "@/lib/file-view-text";
import { cn } from "@/lib/utils";








export type MarkdownViewProps = {
  text: string;

  path?: string | null;

  onOpenRepo?: (target: Extract<LinkTarget, { kind: "repo" }>) => void;

  loadImage?: (path: string) => Promise<string | null>;

  renderLink?: (props: ComponentProps<"a">) => ReactNode | null;
  className?: string;
};

const CALLOUT_STYLE: Record<CalloutKind, string> = {
  note: "border-sky-500/60 bg-sky-500/5",
  tip: "border-emerald-500/60 bg-emerald-500/5",
  important: "border-violet-500/60 bg-violet-500/5",
  warning: "border-amber-500/70 bg-amber-500/5",
  caution: "border-red-500/60 bg-red-500/5",
};
const calloutTitle = (kind: CalloutKind) =>
  ({
    note: fv.calloutNote,
    tip: fv.calloutTip,
    important: fv.calloutImportant,
    warning: fv.calloutWarning,
    caution: fv.calloutCaution,
  })[kind]();

function textOf(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return Children.toArray(node).map(textOf).join("");
}


export function scrollToAnchor(root: HTMLElement | null, id: string) {
  if (!root) return;
  const target = root.querySelector<HTMLElement>(`[id="${CSS.escape(id)}"]`);
  if (!target) return;
  for (
    let node: HTMLElement | null = target.parentElement;
    node && node !== root;
    node = node.parentElement
  )
    if (node instanceof HTMLDetailsElement) node.open = true;
  target.scrollIntoView({ block: "start" });
}

function ExternalImage({ src, alt }: { src: string; alt: string }) {
  const [load, setLoad] = useState(false);
  if (load)

    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt={alt} referrerPolicy="no-referrer" className="max-w-full" />;
  return (
    <button
      type="button"
      data-slot="markdown-external-image"
      onClick={() => setLoad(true)}
      className="text-muted-foreground hover:text-foreground hover:bg-muted/50 inline-flex max-w-full items-center gap-2 rounded-md border border-dashed px-3 py-2 text-xs"
      title={src}
    >
      <ImageOff className="size-4 shrink-0" />
      <span className="truncate">
        {fv.externalImage()}
        {alt ? ` · ${alt}` : ""}
      </span>
    </button>
  );
}

function RepoImage({
  path,
  alt,
  load,
}: {
  path: string;
  alt: string;
  load?: (path: string) => Promise<string | null>;
}) {
  const [src, setSrc] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    if (!load) {
      setSrc(null);
      return;
    }
    load(path).then(
      (url) => alive && setSrc(url),
      () => alive && setSrc(null),
    );
    return () => {
      alive = false;
    };
  }, [path, load]);
  if (src === undefined)
    return <span className="bg-muted inline-block h-16 w-24 animate-pulse rounded" />;
  if (src === null) return <span className="text-muted-foreground">[{alt || path}]</span>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} className="max-w-full" />;
}

function MarkdownCode(props: ComponentProps<"code"> & { node?: unknown }) {
  const { className, children, node: _node, ...rest } = props;
  const lang = /language-([\w-]+)/.exec(className ?? "")?.[1];
  const code = textOf(children);

  if (!lang && !code.includes("\n"))
    return (
      <code
        className={cn("bg-muted rounded px-1.5 py-0.5 font-mono text-[0.9em]", className)}
        {...rest}
      >
        {children}
      </code>
    );
  const body = code.replace(/\n$/, "");
  if (lang === "mermaid")
    return (
      <span className="my-3 block">
        <MermaidView code={body} height={480} />
      </span>
    );
  return <CodeView lang={lang ?? ""} code={body} incomplete={false} />;
}


function useMath(text: string): { remark: PluggableList; rehype: PluggableList } {
  const wanted = hasMath(text);
  const [plugins, setPlugins] = useState<{ remark: PluggableList; rehype: PluggableList } | null>(
    null,
  );
  useEffect(() => {
    if (!wanted || plugins) return;
    let alive = true;
    void Promise.all([import("remark-math"), import("rehype-katex")]).then(([math, katex]) => {
      if (alive)
        setPlugins({
          remark: [math.default],
          rehype: [[katex.default, { throwOnError: false, trust: false, strict: "ignore" }]],
        });
    });
    return () => {
      alive = false;
    };
  }, [wanted, plugins]);
  return wanted && plugins ? plugins : { remark: [], rehype: [] };
}

export function MarkdownView({
  text,
  path = null,
  onOpenRepo,
  loadImage,
  renderLink,
  className,
}: MarkdownViewProps) {
  const math = useMath(text);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const components = useMemo<Components>(
    () => ({
      code: MarkdownCode,

      pre: ({ children }) => <>{children}</>,
      a: (props) => {
        const custom = renderLink?.(props);
        if (custom) return custom;
        const {
          href = "",
          children,
          node: _node,
          ...rest
        } = props as ComponentProps<"a"> & {
          node?: unknown;
        };
        const target = resolveLink(href, path);
        if (target.kind === "external")
          return (
            <a href={target.href} target="_blank" rel="noopener noreferrer" {...rest}>
              {children}
            </a>
          );
        if (target.kind === "anchor")
          return (
            <a
              href={`#${target.id}`}
              {...rest}
              onClick={(event) => {
                event.preventDefault();
                scrollToAnchor(root, target.id);
              }}
            >
              {children}
            </a>
          );
        if (target.kind === "repo" && onOpenRepo)
          return (
            <a
              href="#"
              data-repo-link={target.path}
              {...rest}
              onClick={(event) => {
                event.preventDefault();
                onOpenRepo(target);
              }}
            >
              {children}
            </a>
          );
        return <span className="underline decoration-dotted">{children}</span>;
      },
      img: ({ src, alt = "" }) => {
        const source = imageSource(typeof src === "string" ? src : "", path);
        if (source.kind === "data")
          // eslint-disable-next-line @next/next/no-img-element
          return <img src={source.src} alt={alt} className="max-w-full" />;
        if (source.kind === "external") return <ExternalImage src={source.src} alt={alt} />;
        if (source.kind === "repo")
          return <RepoImage path={source.path} alt={alt} load={loadImage} />;
        return <span className="text-muted-foreground">[{alt}]</span>;
      },
      blockquote: (props) => {
        const {
          children,
          node: _node,
          ...rest
        } = props as ComponentProps<"blockquote"> & {
          node?: unknown;
          "data-callout"?: string;
        };
        const kind = readCalloutKind((rest as Record<string, unknown>)["data-callout"]);
        if (!kind) return <blockquote {...rest}>{children}</blockquote>;
        return (
          <div
            role="note"
            data-callout={kind}
            className={cn("my-4 rounded-md border-l-4 px-4 py-2", CALLOUT_STYLE[kind])}
          >
            <p className="mt-0 mb-1 text-sm font-semibold">{calloutTitle(kind)}</p>
            {children}
          </div>
        );
      },
    }),
    [path, onOpenRepo, loadImage, renderLink, root],
  );
  return (
    <div
      ref={setRoot}
      data-slot="markdown-view"
      className={cn(
        "text-foreground text-[0.9375rem] leading-relaxed break-words",
        "[&_ol]:list-decimal [&_table]:block [&_table]:overflow-x-auto [&_ul]:list-disc",
        "[&_h1]:mt-6 [&_h1]:text-2xl [&_h1]:font-semibold [&_h2]:mt-6 [&_h2]:border-b [&_h2]:pb-1 [&_h2]:text-xl [&_h2]:font-semibold [&_h3]:mt-4 [&_h3]:text-lg [&_h3]:font-semibold",
        "[&_a]:text-primary [&_a]:underline-offset-4 hover:[&_a]:underline [&_li]:my-0.5 [&_ol]:pl-6 [&_p]:my-2 [&_ul]:pl-6",
        "[&_hr]:my-6 [&_td]:border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:px-2 [&_th]:py-1",
        "[&_blockquote]:text-muted-foreground [&_blockquote]:border-l-4 [&_blockquote]:pl-4",
        "[&_kbd]:bg-muted [&_kbd]:rounded [&_kbd]:border [&_kbd]:px-1 [&_kbd]:text-xs",
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={[...REMARK_PLUGINS, ...math.remark]}
        rehypePlugins={[...REHYPE_PLUGINS, ...math.rehype]}
        components={components}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

export default MarkdownView;
