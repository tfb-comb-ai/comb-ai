
import { translate } from "@/i18n/runtime";

import type { CubeBinding, SemanticModelDraft } from "./contracts.gen";
import { fromClip, toClip } from "./editor-shortcuts";
import { cubes, objects, uniqueName, type NativeObject, type Selection } from "./semantic-model";
import { listChanges } from "./undo-history";
import { changePhrases, joinPhrases, NOUN } from "./undo-labels";

const byName = (item: NativeObject) => String(item.name);


export function describeModelChange(before: SemanticModelDraft, after: SemanticModelDraft): string {

  const withBinding = (d: SemanticModelDraft) =>
    cubes(d).map((cube) => ({ ...cube, __binding: d.bindings?.[byName(cube)] }));
  const tables = listChanges(withBinding(before), withBinding(after), byName);
  const phrases = changePhrases(NOUN.table(), { ...tables, changed: [] });
  for (const name of tables.changed) {
    const was = cubes(before).find((c) => c.name === name)!;
    const now = cubes(after).find((c) => c.name === name)!;
    const inner = [
      ...changePhrases(
        NOUN.dimension(),
        listChanges(objects(was.dimensions), objects(now.dimensions), byName),
      ),
      ...changePhrases(
        NOUN.measure(),
        listChanges(objects(was.measures), objects(now.measures), byName),
      ),
      ...changePhrases(NOUN.join(), listChanges(objects(was.joins), objects(now.joins), byName)),
    ];
    phrases.push(
      ...(inner.length
        ? inner.map((phrase) => `${name} · ${phrase}`)
        : changePhrases(NOUN.table(), { added: [], removed: [], changed: [name] })),
    );
  }
  phrases.push(
    ...changePhrases(
      NOUN.view(),
      listChanges(objects(before.native?.views), objects(after.native?.views), byName),
    ),
  );
  if (phrases.length) return joinPhrases(phrases, "");
  const moved = JSON.stringify(before.layout) !== JSON.stringify(after.layout);
  return moved ? translate("host:m_7a3159ee2601") : translate("host:m_b109626e19ec");
}

type CubeClip = { cube: NativeObject; binding?: CubeBinding; layout?: { x?: number; y?: number } };
type ViewClip = { view: NativeObject };


export function copyModelItem(draft: SemanticModelDraft, selection: Selection): string | null {
  if (selection.kind === "cube") {
    const cube = cubes(draft).find((c) => c.name === selection.name);
    if (!cube) return null;
    const clip: CubeClip = {
      cube,
      binding: draft.bindings?.[selection.name],
      layout: draft.layout?.[selection.name],
    };
    return toClip("model.cube", clip);
  }
  if (selection.kind === "view") {
    const view = objects(draft.native?.views).find((v) => v.name === selection.name);
    return view ? toClip("model.view", { view } satisfies ViewClip) : null;
  }
  return null;
}





export function pasteModelItem(
  draft: SemanticModelDraft,
  text: string,
): { draft: SemanticModelDraft; selection: Selection } | null {
  const table = fromClip<CubeClip>(text, "model.cube");
  if (table?.cube) {
    const name = uniqueName(draft, byName(table.cube));
    const collection = table.binding?.collection_id;
    const mounted = draft.collections ?? [];
    return {
      selection: { kind: "cube", name },
      draft: {
        ...draft,
        native: {
          ...draft.native,
          cubes: [...cubes(draft), { ...structuredClone(table.cube), name, joins: [] }],
        },
        bindings: { ...draft.bindings, ...(table.binding ? { [name]: table.binding } : {}) },
        layout: {
          ...draft.layout,
          [name]: { x: (table.layout?.x ?? 60) + 40, y: (table.layout?.y ?? 70) + 180, role: "" },
        },
        ...(collection && !mounted.includes(collection)
          ? { collections: [...mounted, collection] }
          : {}),
      },
    };
  }
  const copied = fromClip<ViewClip>(text, "model.view");
  if (copied?.view) {
    const name = uniqueName(draft, byName(copied.view));
    return {
      selection: { kind: "view", name },
      draft: {
        ...draft,
        native: {
          ...draft.native,
          views: [...objects(draft.native?.views), { ...structuredClone(copied.view), name }],
        },
      },
    };
  }
  return null;
}
