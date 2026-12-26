





import { checkedFields } from "./access-tree";
import type {
  AccessGroupView,
  DataAccessOverrideOut,
  EffectiveViewAccess,
  OverrideBatchItem,
} from "./contracts.gen";

export type ViewChoice = {
  model: string;
  view: string;
  action: "inherit" | "set" | "deny";
  draft: AccessGroupView;

  revision: number;
};


export function startFromGroups(
  model: string,
  effective: EffectiveViewAccess,
  members: readonly string[],
): AccessGroupView {
  const readable = new Set(effective.readable_fields ?? []);
  const masked = members.filter((f) => (effective.masked_fields ?? []).includes(f));
  const fields = members.filter((f) => readable.has(f));
  return fields.length + masked.length === members.length
    ? { model, view: effective.view, field_mode: "all", fields: [], masked }
    : { model, view: effective.view, field_mode: "include", fields, masked };
}


function ranks(draft: AccessGroupView, members: readonly string[]) {
  const on = new Set(checkedFields(draft, members));
  const masked = new Set(draft.masked ?? []);
  return (f: string) => (!on.has(f) ? 0 : masked.has(f) ? 1 : 2);
}


export function diffVsGroups(
  draft: AccessGroupView,
  effective: EffectiveViewAccess,
  members: readonly string[],
): { more: number; less: number } {
  const mine = ranks(draft, members);
  const theirs = ranks(startFromGroups(draft.model, effective, members), members);
  let more = 0;
  let less = 0;
  for (const f of members) {
    if (mine(f) > theirs(f)) more++;
    else if (mine(f) < theirs(f)) less++;
  }
  return { more, less };
}





export function groupsOnly(effective: EffectiveViewAccess): EffectiveViewAccess {
  if (effective.group_accessible == null) return effective;
  return {
    ...effective,
    source: effective.group_accessible ? "groups" : "none",
    accessible: effective.group_accessible,
    readable_fields: effective.group_readable_fields ?? [],
    masked_fields: effective.group_masked_fields ?? [],
  };
}

const key = (mode: string | undefined, fields?: string[] | null, masked?: string[] | null) =>
  JSON.stringify([mode ?? "all", [...(fields ?? [])].sort(), [...(masked ?? [])].sort()]);


export function batchItems(
  choices: readonly ViewChoice[],
  saved: readonly DataAccessOverrideOut[],
): OverrideBatchItem[] {
  return choices.flatMap((c): OverrideBatchItem[] => {
    const row = saved.find((s) => s.model === c.model && s.view === c.view);
    const base = { model: c.model, view: c.view, expected_revision: c.revision };
    if (c.action === "inherit") return row ? [{ ...base, action: "inherit" }] : [];
    if (c.action === "deny") return row?.denied ? [] : [{ ...base, action: "deny" }];
    const { field_mode, fields, masked } = c.draft;
    const same =
      row &&
      !row.denied &&
      key(row.field_mode, row.fields, row.masked) === key(field_mode, fields, masked);
    return same
      ? []
      : [{ ...base, action: "set", field_mode, fields: fields ?? [], masked: masked ?? [] }];
  });
}
