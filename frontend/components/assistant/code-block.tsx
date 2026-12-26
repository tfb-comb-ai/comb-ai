"use client";

import { Children, isValidElement, type ComponentProps, type ReactNode } from "react";
import { useIsCodeFenceIncomplete } from "streamdown";

import type { MessageResponse } from "@/components/ai-elements/message";
import { CodeView } from "@/components/assistant/blocks/code-view";
import { PreviewBlock } from "@/components/assistant/blocks/preview-block";
import { VegaBlock } from "@/components/assistant/blocks/vega-block";
import { classifyFence } from "@/lib/assistant/fence";
import { cn } from "@/lib/utils";


function textOf(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return Children.toArray(node).map(textOf).join("");
}


const NESTED: ComponentProps<typeof MessageResponse>["components"] = {
  code: (props: ComponentProps<"code"> & { node?: unknown }) => <AssistantCode {...props} nested />,
};





export function AssistantCode(
  props: ComponentProps<"code"> & { node?: unknown; nested?: boolean },
) {
  const incomplete = useIsCodeFenceIncomplete();
  const { className, children, node: _node, nested = false, ...rest } = props;

  if (!("data-block" in props)) {
    return (
      <code className={cn("bg-muted rounded px-1.5 py-0.5 font-mono text-sm", className)} {...rest}>
        {children}
      </code>
    );
  }
  const lang = /language-([\w-]+)/.exec(className ?? "")?.[1] ?? "";
  const code = textOf(children).replace(/\n$/, "");
  const kind = classifyFence(lang, code);

  if (kind === "vega") return <VegaBlock lang={lang} code={code} incomplete={incomplete} />;
  if (!nested && (kind === "mermaid" || kind === "svg" || kind === "html" || kind === "markdown"))
    return (
      <PreviewBlock
        kind={kind}
        lang={lang}
        code={code}
        incomplete={incomplete}
        markdownComponents={NESTED}
      />
    );
  return <CodeView lang={lang} code={code} incomplete={incomplete} />;
}
