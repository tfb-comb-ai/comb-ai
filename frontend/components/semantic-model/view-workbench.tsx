"use client";

import { createContext, useContext, useRef, useState, type ReactNode } from "react";

import type { SemanticModelDraft } from "@/lib/contracts.gen";
import { cubes, objects, type NativeObject, type Selection } from "@/lib/semantic-model";
import { rangeSelect } from "@/lib/semantic-members";
import {
  defaultViewModel,
  exposedMembers,
  readView,
  setIncluded,
  viewTree,
  writeView,
  type ExposedMember,
  type TreeNode,
  type ViewModel,
} from "@/lib/semantic-view";

type ViewPath = ViewModel["paths"][number];
export type ViewRead = ReturnType<typeof readView>;

export type ViewWorkbench = {
  disabled: boolean;
  draft: SemanticModelDraft;
  view: NativeObject;
  read: ViewRead;

  model: ViewModel | null;

  roots: string[];

  tree: { node: TreeNode; depth: number }[];

  exposed: ExposedMember[];
  collisions: ReturnType<typeof exposedMembers>["collisions"];
  exposedOf: Map<string, string>;
  clashOf: Map<string, ExposedMember[]>;

  stray: ViewPath[];
  onSelect: (selection: Selection) => void;

  dateOnly: (cube: string, sql: unknown) => boolean;

  replaceView: (next: NativeObject) => void;
  write: (next: ViewModel) => void;

  addRoot: (root: string) => void;

  removeRoot: (root: string) => void;
  has: (joinPath: string, member: string) => boolean;

  toggle: (
    joinPath: string,
    isRoot: boolean,
    member: string,
    shift?: boolean,
    order?: string[],
  ) => void;

  setMany: (joinPath: string, isRoot: boolean, members: string[], on: boolean) => void;
  setAlias: (joinPath: string, member: string, alias: string) => void;
  prefixOf: (joinPath: string, isRoot: boolean) => boolean;
  setPrefix: (joinPath: string, isRoot: boolean, on: boolean) => void;

  enteredElsewhere: (joinPath: string) => string | null;
  removePath: (joinPath: string) => void;
};

const Context = createContext<ViewWorkbench | null>(null);


export const useViewWorkbench = () => useContext(Context);

function flatten(node: TreeNode, depth = 0): { node: TreeNode; depth: number }[] {
  return [{ node, depth }, ...node.children.flatMap((child) => flatten(child, depth + 1))];
}

const keyOf = (joinPath: string, member: string) => `${joinPath}|${member}`;





export function ViewWorkbenchProvider({
  draft,
  name,
  disabled,
  onChange,
  onSelect,
  columnType,
  children,
}: {
  draft: SemanticModelDraft;

  name: string | null;
  disabled: boolean;
  onChange: (next: SemanticModelDraft) => void;
  onSelect: (selection: Selection) => void;

  columnType?: (cube: string, sql: unknown) => string | undefined;
  children: ReactNode;
}) {

  const [kept, setKept] = useState<Record<string, string[]>>({});

  const [pendingPrefix, setPendingPrefix] = useState<Record<string, boolean>>({});
  const anchor = useRef<{ joinPath: string; member: string } | null>(null);

  const view = name ? objects(draft.native?.views).find((v) => v.name === name) : undefined;
  if (!name || !view) return <Context.Provider value={null}>{children}</Context.Provider>;

  const read = readView(draft, view);
  const model: ViewModel | null = read.ok ? read.model : null;
  const exists = new Set(cubes(draft).map((cube) => String(cube.name)));
  const roots = model
    ? [...new Set([...model.roots, ...(kept[name] ?? [])])].filter((root) => exists.has(root))
    : [];
  const current: ViewModel | null = model ? { ...model, roots } : null;

  const write = (next: ViewModel, keep: string[] = [...new Set([...roots, ...next.roots])]) => {
    setKept({ ...kept, [name]: keep });
    onChange(withView(draft, view, writeView(view, next)));
  };
  const updatePath = (joinPath: string, isRoot: boolean, fn: (path: ViewPath) => ViewPath) => {
    if (!current) return;
    const existing = current.paths.find((path) => path.joinPath === joinPath);
    const next = fn(
      existing ?? { joinPath, prefix: pendingPrefix[joinPath] ?? !isRoot, includes: [] },
    );
    write({
      ...current,
      paths: existing
        ? current.paths.map((path) => (path === existing ? next : path))
        : [...current.paths, next],
    });
  };

  const tree = roots.flatMap((root) => flatten(viewTree(draft, root)));
  const inTree = new Set(tree.map((item) => item.node.joinPath));
  const stray = (current?.paths ?? []).filter(
    (path) => path.includes.length && !inTree.has(path.joinPath),
  );
  const { members: exposed, collisions } = current
    ? exposedMembers(draft, writeView(view, current))
    : { members: [], collisions: [] };
  const exposedOf = new Map(exposed.map((m) => [keyOf(m.joinPath, m.member), m.exposed]));
  const clashOf = new Map(
    collisions.flatMap(({ members }) =>
      members.map((m) => [keyOf(m.joinPath, m.member), members.filter((o) => o !== m)] as const),
    ),
  );

  const entries = new Map<string, Set<string>>();
  for (const path of current?.paths ?? []) {
    if (!path.includes.length) continue;
    const hops = path.joinPath.split(".");
    hops.forEach((cube, i) =>
      entries.set(
        cube,
        (entries.get(cube) ?? new Set<string>()).add(hops.slice(0, i + 1).join(".")),
      ),
    );
  }

  const has = (joinPath: string, member: string) =>
    !!current?.paths.find((p) => p.joinPath === joinPath)?.includes.some((i) => i.name === member);

  const value: ViewWorkbench = {
    disabled,
    draft,
    view,
    read,
    model: current,
    roots,
    tree,
    exposed,
    collisions,
    exposedOf,
    clashOf,
    stray,
    onSelect,
    dateOnly: (cube, sql) => columnType?.(cube, sql) === "date",
    replaceView: (next) => onChange(withView(draft, view, next)),
    write: (next) => write(next),
    addRoot: (root) =>
      roots.length
        ? setKept({ ...kept, [name]: [...roots, root] })
        : write(defaultViewModel(draft, root)),
    removeRoot: (root) =>
      current &&
      write(
        { ...current, paths: current.paths.filter((p) => p.joinPath.split(".")[0] !== root) },
        roots.filter((r) => r !== root),
      ),
    has,
    toggle: (joinPath, isRoot, member, shift = false, order = []) => {
      const wasOn = has(joinPath, member);
      const from = shift && anchor.current?.joinPath === joinPath ? anchor.current.member : null;
      anchor.current = { joinPath, member };
      const names = from ? [...rangeSelect(order, from, member, new Set())] : [member];

      updatePath(joinPath, isRoot, (p) => ({
        ...p,
        includes: setIncluded(p.includes, names, !wasOn),
      }));
    },
    setMany: (joinPath, isRoot, members, on) =>
      updatePath(joinPath, isRoot, (p) => ({
        ...p,
        includes: setIncluded(p.includes, members, on),
      })),
    setAlias: (joinPath, member, alias) =>
      updatePath(joinPath, false, (path) => ({
        ...path,
        includes: path.includes.map((item) =>
          item.name === member
            ? { name: member, ...(alias && alias !== member ? { alias } : {}) }
            : item,
        ),
      })),
    prefixOf: (joinPath, isRoot) =>
      current?.paths.find((p) => p.joinPath === joinPath)?.prefix ??
      pendingPrefix[joinPath] ??
      !isRoot,
    setPrefix: (joinPath, isRoot, on) =>
      current?.paths.some((p) => p.joinPath === joinPath)
        ? updatePath(joinPath, isRoot, (p) => ({ ...p, prefix: on }))
        : setPendingPrefix({ ...pendingPrefix, [joinPath]: on }),
    enteredElsewhere: (joinPath) => {
      const hops = joinPath.split(".");
      for (let i = 0; i < hops.length; i++) {
        const at = hops.slice(0, i + 1).join(".");
        const other = [...(entries.get(hops[i]) ?? [])].find((entry) => entry !== at);
        if (other) return other;
      }
      return null;
    },
    removePath: (joinPath) =>
      current && write({ ...current, paths: current.paths.filter((p) => p.joinPath !== joinPath) }),
  };
  return <Context.Provider value={value}>{children}</Context.Provider>;
}


function withView(
  draft: SemanticModelDraft,
  view: NativeObject,
  next: NativeObject,
): SemanticModelDraft {
  const raw = draft.native?.views;
  const views = Array.isArray(raw) ? raw : [];
  return {
    ...draft,
    native: { ...draft.native, views: views.map((v) => (v === view ? next : v)) },
  };
}
