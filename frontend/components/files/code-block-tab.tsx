"use client";

import dynamic from "next/dynamic";

import { Skeleton } from "@/components/ui/skeleton";
import { codeBlockOf } from "@/lib/assistant/code-tab-bus";
import { codeFenceMeta } from "@/lib/assistant/code-fence";
import { fv } from "@/lib/file-view-text";

const CodeReader = dynamic(() => import("@/components/code/code-reader"), {
  ssr: false,
  loading: () => <Skeleton className="m-4 h-64" />,
});






export function CodeBlockTab({ id }: { id: string }) {
  const block = codeBlockOf(id);
  if (!block)
    return <p className="text-muted-foreground p-6 text-center text-sm">{fv.codeBlockGone()}</p>;
  const meta = codeFenceMeta(block.lang, block.code);
  return <CodeReader path={`code.${meta.extension}`} lang={block.lang} text={block.code} />;
}
