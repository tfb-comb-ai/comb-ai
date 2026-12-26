"use client";

import { useQuery } from "@tanstack/react-query";
import { useCallback } from "react";

import type { CodeSelection } from "@/components/code/line-menu";
import { FileViewer } from "@/components/files/file-viewer";
import { api } from "@/lib/api";
import { svgDataUrl } from "@/lib/assistant/sanitize";
import { addSnippetToChat, repoSnippetRead, snippetItem } from "@/lib/assistant/snippet";
import { codeApi } from "@/lib/code-repo";
import { codeFileLink } from "@/lib/code-open-file";
import type { CodeFile } from "@/lib/contracts.gen";
import type { LinkTarget } from "@/lib/markdown/pipeline";
import type { RepoFileRef } from "@/lib/studio/tabs";


export function repoReadParams(read: string): Record<string, string | null> {
  if (read === "live") return {};
  if (read.startsWith("change:")) return { change: read.slice("change:".length) };
  return { commit: read };
}






export function RepoFileView({
  file,
  line,
  onOpen,
  onAddToChat,
}: {
  file: RepoFileRef;
  line?: number | null;
  onOpen?: (target: RepoFileRef, line?: number) => void;
  onAddToChat?: (selection: CodeSelection) => void;
}) {
  const params = repoReadParams(file.read);
  const read = useQuery({
    queryKey: ["code", file.space, "file", file.path, file.read],
    queryFn: ({ signal }) =>
      api.get<CodeFile>(codeApi(file.space, "/file", { path: file.path, ...params }), signal),
    retry: false,
    staleTime: file.read === "live" || file.read.startsWith("change:") ? 0 : Infinity,
  });
  const loadImage = useCallback(
    async (path: string) => {
      if (!path.toLowerCase().endsWith(".svg")) return null;
      const svg = await api.get<CodeFile>(
        codeApi(file.space, "/file", { path, ...repoReadParams(file.read) }),
      );
      return svgDataUrl(svg.content);
    },
    [file.space, file.read],
  );
  const snippetRead = repoSnippetRead(file.read);
  const addToChat =
    onAddToChat ??
    (snippetRead
      ? (sel: CodeSelection) =>
          addSnippetToChat(
            snippetItem(
              { source: "repo", path: file.path, read: snippetRead },
              sel.lines,
              sel.text,
            ),
          )
      : undefined);
  const openRepo = (target: Extract<LinkTarget, { kind: "repo" }>) =>
    onOpen?.({ space: file.space, path: target.path, read: file.read }, target.line);
  return (
    <FileViewer
      name={file.path}
      label={file.path}
      size={read.data ? read.data.content.length : null}
      text={read.isError ? null : read.data?.content}
      path={file.path}
      line={line}
      onOpenRepo={onOpen ? openRepo : undefined}
      loadImage={loadImage}
      onAddToChat={addToChat}
      linkFor={(start, end) => codeFileLink(window.location.origin, file.path, start, end)}
    />
  );
}
