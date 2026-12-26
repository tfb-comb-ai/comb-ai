"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  ConnectionMode,
  MarkerType,
  applyNodeChanges,
  type Connection,
  type Edge,
  type Node,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { toast } from "sonner";
import { StickyNote } from "lucide-react";
import { WandSparkles } from "@/components/icons/animated";
import { useAppearance } from "@/components/appearance/provider";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import { ConnectionDialog } from "@/components/workspace/connection-dialog";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { api } from "@/lib/api";
import { useWhoAmI } from "@/lib/hooks";
import type {
  DatasetSpec,
  SemanticModelDraft,
  SemanticModelIssue,
  SemanticModelNoteRecord,
} from "@/lib/contracts.gen";
import { modelNotesPath, notesUnavailable, useModelNotes } from "@/lib/semantic-model-hooks";
import {
  arrangeCubes,
  cubes,
  findJoin,
  inferRelationship,
  joinSql,
  objects,
  parseJoinKeys,
  physicalType,
  pairTwoWayJoins,
  removeJoin,
  upsertJoin,
  type Selection,
} from "@/lib/semantic-model";
import { sortByName } from "@/lib/view-columns";
import { issuesAt, worstSeverity } from "./issues-badge";
import { JoinEdge, type JoinEdgeData } from "./join-edge";
import { NoteNode, type NoteNodeData } from "./note-node";
import { TableNode, visibleRowCount, type TableNodeData } from "./table-node";

const nodeTypes = { table: TableNode, note: NoteNode };
const edgeTypes = { join: JoinEdge };
const REL: Record<string, string> = { many_to_one: "N:1", one_to_many: "1:N", one_to_one: "1:1" };
const column = (handle?: string | null) => handle?.replace(/:(left|right)$/, "") ?? "";

const portLabel = (id: string) =>
  id.endsWith(":left") && !id.startsWith("__table:") ? id.slice(0, -5) : null;

export type CanvasHandle = {

  centre: () => { x: number; y: number } | undefined;
  focus: (nodeIds: string[]) => void;

  highlight: (target: { cube: string; columns: string[] }[] | null) => void;
  arrange: () => void;
};

export function ModelCanvas({
  ref,
  draft,
  modelId,
  canAddNote,
  sourceOf,
  issues,
  selection,
  disabled,
  onChange,
  onSelect,
  onSelfConnect,
  onRequestRemove,
  onDuplicateAsRole,
  onEditCube,
  onOpenCube,
}: {
  ref: Ref<CanvasHandle>;
  draft: SemanticModelDraft;
  modelId: string;
  canAddNote: boolean;
  sourceOf: (cube: string) => { dataset: DatasetSpec | undefined; label: string };
  issues: SemanticModelIssue[];
  selection: Selection;
  disabled: boolean;
  onChange: (draft: SemanticModelDraft) => void;
  onSelect: (selection: Selection) => void;
  onSelfConnect: (cube: string) => void;
  onRequestRemove: (cube: string) => void;
  onDuplicateAsRole: (cube: string) => void;

  onEditCube: (cube: string) => void;

  onOpenCube: (cube: string) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const { resolvedMode } = useAppearance();
  const actorId = useWhoAmI().data?.actor_id;
  const notesPath = modelNotesPath(modelId);
  const notes = useModelNotes(modelId);
  const wrapper = useRef<HTMLDivElement | null>(null);
  const flow = useRef<ReactFlowInstance<Node, Edge<JoinEdgeData>> | null>(null);
  const dragging = useRef(new Set<string>());
  const contextPosition = useRef<{ x: number; y: number } | null>(null);
  const reduceMotion = usePrefersReducedMotion();


  useEffect(() => {
    const box = wrapper.current;
    if (!box) return;
    let last = { w: box.clientWidth, h: box.clientHeight };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      const size = { w: box.clientWidth, h: box.clientHeight };
      if (!size.w || !size.h || (size.w === last.w && size.h === last.h)) return;
      last = size;
      clearTimeout(timer);

      timer = setTimeout(() => {
        const instance = flow.current;
        if (!instance) return;
        const rect = box.getBoundingClientRect();
        const topLeft = instance.screenToFlowPosition({ x: rect.left, y: rect.top });
        const bottomRight = instance.screenToFlowPosition({ x: rect.right, y: rect.bottom });
        const outside = instance.getNodes().some((node) => {
          if (node.type !== "table") return false;
          const w = node.measured?.width ?? node.width ?? 0;
          const h = node.measured?.height ?? node.height ?? 0;
          return (
            node.position.x < topLeft.x ||
            node.position.y < topLeft.y ||
            node.position.x + w > bottomRight.x ||
            node.position.y + h > bottomRight.y
          );
        });
        if (outside) void instance.fitView({ duration: reduceMotion ? 0 : 250, padding: 0.15 });
      }, 150);
    });
    observer.observe(box);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [reduceMotion]);
  const [nodes, setNodes] = useState<Node[]>([]);
  const [highlight, setHighlight] = useState<{ cube: string; columns: string[] }[] | null>(null);

  async function updateNote(
    note: SemanticModelNoteRecord,
    content: string,
    position: { x: number; y: number } = note,
  ) {
    try {
      await api.put(`${notesPath}/${encodeURIComponent(note.id)}`, {
        content,
        x: position.x,
        y: position.y,
        expected_revision: note.revision,
      });
      await notes.refetch();
      return null;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : translate("host:m_eda8f9c7132f"));
      const latest = await notes.refetch();
      return latest.data?.find((item) => item.id === note.id)?.content ?? note.content ?? "";
    }
  }
  async function deleteNote(note: SemanticModelNoteRecord) {
    try {
      await api.delete(`${notesPath}/${encodeURIComponent(note.id)}`);
      await notes.refetch();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : translate("host:m_623eeb79406d"));
    }
  }
  async function addNote(position?: { x: number; y: number }) {
    try {
      await api.post(notesPath, {
        content: "",
        ...(position ?? viewportCentre() ?? { x: 100, y: 100 }),
      });
      await notes.refetch();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : translate("host:m_8ac32249d1a8"));
    }
  }
  function viewportCentre() {
    const rect = wrapper.current?.getBoundingClientRect();
    return rect && flow.current
      ? flow.current.screenToFlowPosition({
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        })
      : undefined;
  }


  const joins = useMemo(() => {
    const names = new Set(cubes(draft).map((cube) => String(cube.name)));
    return cubes(draft).flatMap((cube) =>
      objects(cube.joins).flatMap((join, index) => {
        const source = String(cube.name);
        const target = String(join.name);
        if (!names.has(target) || target === source) return [];
        const pairs = parseJoinKeys(String(join.sql ?? ""), source, target);
        return [{ source, target, index, relationship: join.relationship, pairs }];
      }),
    );
  }, [draft]);


  const viewPaths = useMemo(() => {
    if (selection.kind !== "view") return null;
    const view = objects(draft.native?.views).find((item) => item.name === selection.name);
    return objects(view?.cubes).map((path) => String(path.join_path ?? "").split("."));
  }, [draft, selection]);

  const tableNodes = useMemo<Node<TableNodeData>[]>(() => {
    const linked = new Set(joins.flatMap((join) => [join.source, join.target]));
    const onView = new Set(viewPaths?.flat());
    const roots = new Set(viewPaths?.map((path) => path[0]));

    const chosen =
      selection.kind === "join"
        ? joins.find((j) => j.source === selection.source && j.target === selection.target)
        : undefined;
    const joinColumnsOf = (cube: string) =>
      chosen
        ? [
            ...(chosen.source === cube ? (chosen.pairs ?? []).map((p) => p.source) : []),
            ...(chosen.target === cube ? (chosen.pairs ?? []).map((p) => p.target) : []),
          ]
        : [];
    return cubes(draft).map((cube, index) => {
      const name = String(cube.name);
      const { dataset, label } = sourceOf(name);
      const at = draft.layout?.[name];
      return {
        id: name,
        type: "table",
        position: { x: at?.x ?? 60 + index * 300, y: at?.y ?? 70 },

        ...(at?.width ? { width: at.width } : {}),
        ...(at?.height ? { height: at.height } : {}),
        selected: selection.kind === "cube" && selection.name === name,
        draggable: !disabled,
        data: {
          name,
          title: typeof cube.title === "string" ? cube.title : undefined,
          dataset: label,
          role: at?.role ?? "",
          severity: worstSeverity(issuesAt(issues, ["cubes", name])),
          isolated: !linked.has(name),
          root: roots.has(name),
          dimmed: !!viewPaths && !onView.has(name),

          columns: sortByName(
            (dataset?.columns ?? []).map((col) => ({
              name: col.column,
              physicalType: physicalType(col),
              primary: (dataset?.primary_key ?? []).includes(col.column),
            })),
          ),
          highlighted: [
            ...(highlight?.find((h) => h.cube === name)?.columns ?? []),
            ...joinColumnsOf(name),
          ],
          sized: !!at?.height,
          onResize: (width: number, height: number) =>
            onChange({
              ...draft,
              layout: {
                ...draft.layout,
                [name]: {
                  ...draft.layout?.[name],
                  role: draft.layout?.[name]?.role ?? "",
                  width: Math.round(width),
                  height: Math.round(height),
                },
              },
            }),
          onEdit: () => onEditCube(name),
          onDuplicate: () => onDuplicateAsRole(name),
          onCopyName: () =>
            void navigator.clipboard.writeText(name).then(
              () => toast.success(translate("host:m_d63de53e7436")),
              () => toast.error(translate("host:m_fbd8873a602f")),
            ),
          onDelete: () => onRequestRemove(name),
          actionsDisabled: disabled,
        },
      };
    });
  }, [
    draft,
    joins,
    viewPaths,
    sourceOf,
    issues,
    selection,
    highlight,
    disabled,
    onSelect,
    onDuplicateAsRole,
    onRequestRemove,
    onEditCube,
    onChange,
    uiLocale,
  ]);

  const noteNodes = useMemo<Node<NoteNodeData>[]>(
    () =>
      (notes.data ?? []).map((note) => ({
        id: `note:${note.id}`,
        type: "note",
        position: { x: note.x, y: note.y },
        draggable: note.author_id === actorId,
        data: {
          content: note.content ?? "",
          author: note.author_name,
          authorId: note.author_id,
          mine: note.author_id === actorId,
          onSave: (content: string) => updateNote(note, content),
          onDelete: () => void deleteNote(note),
        },
      })),
    [notes.data, actorId, notesPath],
  );


  useEffect(() => {
    setNodes((current) => {
      const previous = new Map(current.map((node) => [node.id, node]));
      return [...tableNodes, ...noteNodes].map((node) => {
        const old = previous.get(node.id);
        if (!old) return node;
        return {
          ...old,
          ...node,
          position: dragging.current.has(node.id) ? old.position : node.position,
        };
      });
    });
  }, [tableNodes, noteNodes]);

  const edges = useMemo<Edge<JoinEdgeData>[]>(() => {
    const positions = new Map(nodes.map((node) => [node.id, node.position]));
    const columnsOf = new Map(tableNodes.map((node) => [node.id, node.data.columns]));
    const handle = (cube: string, col: string | undefined, side: string) =>
      `${col && columnsOf.get(cube)?.some((c) => c.name === col) ? col : "__table"}:${side}`;
    const onView = new Set(
      viewPaths?.flatMap((path) => path.slice(1).map((cube, i) => `${path[i]}>${cube}`)),
    );

    const lines = pairTwoWayJoins(joins);

    const pairKey = (join: (typeof joins)[number]) => [join.source, join.target].sort().join("\0");
    const siblings = new Map<string, number>();
    const seen = new Map<string, number>();
    for (const join of lines) siblings.set(pairKey(join), (siblings.get(pairKey(join)) ?? 0) + 1);
    const picked = (a: string, b: string) =>
      selection.kind === "join" && selection.source === a && selection.target === b;
    return lines.map((join) => {
      const back = join.reverse;
      const key = pairKey(join);
      const nth = seen.get(key) ?? 0;
      seen.set(key, nth + 1);
      const offset = (nth - ((siblings.get(key) ?? 1) - 1) / 2) * 14;
      const from = positions.get(join.source);
      const to = positions.get(join.target);
      const flip = !!from && !!to && from.x > to.x;
      const first = join.pairs?.[0];
      const keys = join.pairs
        ? join.pairs.length > 1
          ? translate("host:m_0bfa0dc200c6", { v0: join.pairs.length })
          : ""
        : translate("host:m_4eafa9e925b3");
      return {
        id: `${join.source}>${join.target}#${join.index}`,
        type: "join",
        source: join.source,
        target: join.target,
        sourceHandle: handle(join.source, first?.source, flip ? "left" : "right"),
        targetHandle: handle(join.target, first?.target, flip ? "right" : "left"),
        markerEnd: { type: MarkerType.ArrowClosed },
        ...(back ? { markerStart: { type: MarkerType.ArrowClosed } } : {}),
        selected: picked(join.source, join.target) || picked(join.target, join.source),
        data: {
          label: [
            REL[String(join.relationship)] ?? translate("host:m_6a5371738caf"),
            back ? translate("host:m_52904a7c88f9") : "",
            keys,
          ]
            .filter(Boolean)
            .join(" · "),
          severity: worstSeverity([
            ...issuesAt(issues, ["cubes", join.source, "joins", join.target]),
            ...(back ? issuesAt(issues, ["cubes", back.source, "joins", back.target]) : []),
          ]),
          dimmed:
            !!viewPaths &&
            !onView.has(`${join.source}>${join.target}`) &&
            !onView.has(`${join.target}>${join.source}`),
          offset,

          onDelete: disabled
            ? undefined
            : () => {
                const once = removeJoin(draft, join.source, join.target);
                onChange(back ? removeJoin(once, back.source, back.target) : once);
              },
        },
      };
    });
  }, [nodes, tableNodes, joins, viewPaths, selection, issues, disabled, draft, onChange, uiLocale]);

  const primaryKey = (cube: string) => sourceOf(cube).dataset?.primary_key ?? [];
  function connect(connection: Connection) {
    const { source, target } = connection;
    const pair = {
      source: column(connection.sourceHandle),
      target: column(connection.targetHandle),
    };
    if (disabled || !pair.source || !pair.target) return;
    if (source === target) return onSelfConnect(source);
    const select = () => onSelect({ kind: "join", source, target });
    const existing = findJoin(draft, source, target);
    if (existing) {

      const pairs = parseJoinKeys(String(existing.sql ?? ""), source, target);
      if (!pairs) {
        select();
        toast.info(translate("host:m_4ffc399463f8"));
        return;
      }
      if (!pairs.some((p) => p.source === pair.source && p.target === pair.target))
        onChange(upsertJoin(draft, source, target, { sql: joinSql(target, [...pairs, pair]) }));
      return select();
    }
    const { relationship, missingTargetPk } = inferRelationship(
      primaryKey(source),
      primaryKey(target),
      [pair],
    );
    if (missingTargetPk.length)
      toast.info(translate("host:m_7b6ee034e627", { v0: missingTargetPk.join("、") }));
    onChange(
      upsertJoin(draft, source, target, {
        ...(relationship ? { relationship } : {}),
        sql: joinSql(target, [pair]),
      }),
    );
    select();
  }

  function arrange() {
    const rowCounts = Object.fromEntries(
      tableNodes.map((node) => [node.id, visibleRowCount(node.data, node.height)]),
    );
    onChange(arrangeCubes(draft, rowCounts));

    requestAnimationFrame(() =>
      requestAnimationFrame(() => void flow.current?.fitView({ duration: 200, padding: 0.15 })),
    );
  }

  useImperativeHandle(ref, () => ({
    centre: () => {
      const at = viewportCentre();
      if (!at) return undefined;
      let p = { x: at.x - 128, y: at.y - 60 };
      const taken = Object.values(draft.layout ?? {});
      while (taken.some((l) => Math.abs((l.x ?? 0) - p.x) < 24 && Math.abs((l.y ?? 0) - p.y) < 24))
        p = { x: p.x + 32, y: p.y + 32 };
      return p;
    },
    focus: (nodeIds) =>
      void flow.current?.fitView({
        nodes: nodeIds.map((id) => ({ id })),
        duration: 300,
        padding: 0.4,
        maxZoom: 1.2,
      }),
    highlight: (target) => {
      setHighlight(target);

      if (target?.length)
        requestAnimationFrame(() =>
          requestAnimationFrame(
            () =>
              void flow.current?.fitView({
                nodes: target.map((item) => ({ id: item.cube })),
                duration: 300,
                padding: 0.4,
                maxZoom: 1.2,
              }),
          ),
        );
    },
    arrange,
  }));

  return (
    <div className="relative h-full w-full" ref={wrapper}>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            className="h-full w-full"
            onContextMenu={(event) => {
              contextPosition.current =
                flow.current?.screenToFlowPosition({ x: event.clientX, y: event.clientY }) ?? null;
            }}
          >
            <ReactFlow
              colorMode={resolvedMode}

              proOptions={{ hideAttribution: true }}
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              connectionMode={ConnectionMode.Loose}
              nodesConnectable={!disabled}
              isValidConnection={(c) => !disabled && !!c.source && c.source !== c.target}
              onConnect={connect}
              onConnectEnd={(_, state) => {

                if (
                  !disabled &&
                  state.fromNode &&
                  state.toNode?.id === state.fromNode.id &&
                  state.toHandle?.id !== state.fromHandle?.id
                )
                  onSelfConnect(state.fromNode.id);
              }}
              onInit={(instance) => {
                flow.current = instance;
              }}
              autoPanOnNodeDrag={false}
              onNodeClick={(_, node) => {
                if (node.type === "table") onSelect({ kind: "cube", name: node.id });
              }}
              onNodeDoubleClick={(_, node) => {
                if (node.type === "table") onOpenCube(node.id);
              }}
              zoomOnDoubleClick={false}
              onEdgeClick={(_, edge) =>
                onSelect({ kind: "join", source: edge.source, target: edge.target })
              }
              onPaneClick={() => onSelect({ kind: "model" })}

              onNodesChange={(changes) =>
                setNodes((current) =>
                  applyNodeChanges(
                    changes.filter((change) => change.type !== "select"),
                    current,
                  ),
                )
              }
              onNodeDragStart={(_, __, dragged) => {
                dragging.current = new Set(dragged.map((node) => node.id));
              }}
              onNodeDragStop={(_, __, dragged) => {
                const tables = dragged.filter((node) => node.type === "table");
                if (tables.length)
                  onChange({
                    ...draft,
                    layout: {
                      ...draft.layout,
                      ...Object.fromEntries(
                        tables.map((node) => [
                          node.id,
                          {
                            ...draft.layout?.[node.id],
                            ...node.position,
                            role: draft.layout?.[node.id]?.role ?? "",
                          },
                        ]),
                      ),
                    },
                  });
                const moved = dragged.flatMap((node) => {
                  const note = notes.data?.find((item) => `note:${item.id}` === node.id);
                  return note ? [updateNote(note, note.content ?? "", node.position)] : [];
                });
                void Promise.allSettled(moved).finally(() => dragging.current.clear());
              }}
              fitView
              deleteKeyCode={null}
            >
              <ConnectionDialog
                onConnect={connect}
                isValidConnection={(c) => !!c.source && c.source !== c.target}
                portLabel={portLabel}
                onDeleteEdge={(id) => {
                  const edge = edges.find((item) => item.id === id);
                  if (edge) onChange(removeJoin(draft, edge.source, edge.target));
                }}
                disabled={disabled}
                extra={

                  <Button variant="outline" disabled={!canAddNote} onClick={() => void addNote()}>
                    <StickyNote data-icon="inline-start" /> {translate("host:m_e3c5f4c93feb")}
                  </Button>
                }
              />
              <Background />
              <Controls />
            </ReactFlow>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-44">
          <ContextMenuItem
            disabled={!canAddNote}
            onSelect={() => void addNote(contextPosition.current ?? undefined)}
          >
            <StickyNote /> {translate("host:m_e9882ca465d6")}{" "}
          </ContextMenuItem>
          <ContextMenuItem disabled={!tableNodes.length || disabled} onSelect={arrange}>
            <WandSparkles /> {translate("host:m_0a51180a962a")}{" "}
          </ContextMenuItem>
          <ContextMenuItem
            onSelect={() => void flow.current?.fitView({ duration: 200, padding: 0.15 })}
          >
            {" "}
            {translate("host:m_17f4694a69db")}{" "}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      {notesUnavailable(notes.error) && (
        <p className="text-muted-foreground bg-card/90 pointer-events-none absolute top-2 left-2 z-10 rounded-md border px-2 py-1 text-xs">
          {translate("common:codeRepo.modelEditor.notesUnavailable")}
        </p>
      )}
      {!tableNodes.length && (
        <div className="pointer-events-none absolute inset-0 flex items-center">
          <Empty>
            <EmptyHeader>
              <EmptyTitle>{translate("host:m_c73d7dc41efd")}</EmptyTitle>
              <EmptyDescription> {translate("host:m_5ef53cc5eca0")} </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </div>
      )}
    </div>
  );
}
