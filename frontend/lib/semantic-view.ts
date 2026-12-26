import { translate } from "@/i18n/runtime";
import type { SemanticModelDraft } from "./contracts.gen";
import { cubes, isObject, objects, uniqueName, type NativeObject } from "./semantic-model";

export type ViewInclude = string | { name: string; alias?: string };
export type TreeNode = {
  cube: string;
  joinPath: string;
  relationship: string | null;
  children: TreeNode[];
};





export function viewTree(draft: SemanticModelDraft, root: string): TreeNode {
  const byName = new Map(cubes(draft).map((cube) => [String(cube.name), cube]));
  const walk = (
    cube: string,
    joinPath: string,
    relationship: string | null,
    branch: string[],
  ): TreeNode => {
    const seen = new Set<string>();
    const children = objects(byName.get(cube)?.joins).flatMap((join) => {
      const target = String(join.name);
      if (!byName.has(target) || branch.includes(target) || seen.has(target)) return [];
      seen.add(target);
      const hop = typeof join.relationship === "string" ? join.relationship : null;
      return [walk(target, `${joinPath}.${target}`, hop, [...branch, target])];
    });
    return { cube, joinPath, relationship, children };
  };
  return walk(root, root, null, [root]);
}

export type ViewModel = {

  roots: string[];
  paths: { joinPath: string; prefix: boolean; includes: { name: string; alias?: string }[] }[];
};


export function setIncluded(
  includes: ViewModel["paths"][number]["includes"],
  names: string[],
  on: boolean,
): ViewModel["paths"][number]["includes"] {
  if (!on) return includes.filter((item) => !names.includes(item.name));
  const have = new Set(includes.map((item) => item.name));
  return [...includes, ...names.filter((name) => !have.has(name)).map((name) => ({ name }))];
}

const isInclude = (item: unknown) =>
  typeof item === "string" ||
  (isObject(item) &&
    typeof item.name === "string" &&
    (item.alias === undefined || typeof item.alias === "string"));






export function readView(
  draft: SemanticModelDraft,
  view: NativeObject,
):
  | { ok: true; model: ViewModel }
  | {
      ok: false;
      reason: "wildcard" | "excludes" | "folders" | "invalid";
      message: string;
    } {
  const raw = view.cubes ?? [];
  const valid =
    Array.isArray(raw) &&
    raw.every(
      (path) =>
        isObject(path) &&
        typeof path.join_path === "string" &&
        path.join_path !== "" &&
        (path.includes === undefined ||
          path.includes === "*" ||
          (Array.isArray(path.includes) && path.includes.every(isInclude))) &&
        (path.excludes === undefined ||
          (Array.isArray(path.excludes) && path.excludes.every((e) => typeof e === "string"))) &&
        (path.prefix === undefined || typeof path.prefix === "boolean"),
    );
  if (!valid) return { ok: false, reason: "invalid", message: translate("host:m_79ab270342eb") };
  const paths = objects(raw);
  if (view.folders !== undefined && !(Array.isArray(view.folders) && !view.folders.length))
    return { ok: false, reason: "folders", message: translate("host:m_4f06bbb901b7") };
  if (paths.some((path) => path.includes === "*"))
    return {
      ok: false,
      reason: "wildcard",
      message: translate("host:m_da8b64b3945b"),
    };
  if (paths.some((path) => Array.isArray(path.excludes) && path.excludes.length))
    return { ok: false, reason: "excludes", message: translate("host:m_db68e7770cf4") };
  return {
    ok: true,
    model: {
      roots: [...new Set(paths.map((path) => String(path.join_path).split(".")[0]))],
      paths: paths.map((path) => ({
        joinPath: String(path.join_path),
        prefix: path.prefix === true,
        includes: (Array.isArray(path.includes) ? (path.includes as ViewInclude[]) : []).map(
          (item) =>
            typeof item === "string"
              ? { name: item }
              : { name: item.name, ...(item.alias ? { alias: item.alias } : {}) },
        ),
      })),
    },
  };
}





export function writeView(view: NativeObject, model: ViewModel): NativeObject {
  const previous = new Map(objects(view.cubes).map((path) => [String(path.join_path), path]));
  return {
    ...view,
    cubes: model.paths.flatMap((path) => {
      const includes = path.includes.filter((item) => item.name && item.name !== "*");
      if (!includes.length) return [];
      const {
        join_path: _joinPath,
        prefix: _prefix,
        includes: oldIncludes,
        excludes: _excludes,
        ...rest
      } = previous.get(path.joinPath) ?? {};
      const extras = new Map(objects(oldIncludes).map((item) => [String(item.name), item]));
      return [
        {
          ...rest,
          join_path: path.joinPath,
          ...(path.prefix ? { prefix: true } : {}),
          includes: includes.map((item) => {
            const { name: _name, alias: _alias, ...kept } = extras.get(item.name) ?? {};
            return item.alias || Object.keys(kept).length
              ? { ...kept, name: item.name, ...(item.alias ? { alias: item.alias } : {}) }
              : item.name;
          }),
        },
      ];
    }),
  };
}

export type ExposedMember = {
  exposed: string;
  kind: "dimension" | "measure" | "segment";
  cube: string;
  member: string;
  joinPath: string;
};

const KINDS = [
  ["dimensions", "dimension"],
  ["measures", "measure"],
  ["segments", "segment"],
] as const;

function memberKinds(cube: NativeObject | undefined): Map<string, ExposedMember["kind"]> {
  const kinds = new Map<string, ExposedMember["kind"]>();
  for (const [key, kind] of KINDS)
    for (const member of objects(cube?.[key]))
      if (!kinds.has(String(member.name))) kinds.set(String(member.name), kind);
  return kinds;
}






export function exposedMembers(
  draft: SemanticModelDraft,
  view: NativeObject,
): { members: ExposedMember[]; collisions: { exposed: string; members: ExposedMember[] }[] } {
  const byName = new Map(cubes(draft).map((cube) => [String(cube.name), cube]));
  const members: ExposedMember[] = [];
  for (const path of objects(view.cubes)) {
    const joinPath = String(path.join_path ?? "");
    const cube = joinPath.split(".").at(-1) ?? "";
    const kinds = memberKinds(byName.get(cube));
    const excluded = new Set(Array.isArray(path.excludes) ? path.excludes.map(String) : []);
    const includes =
      path.includes === "*"
        ? [...kinds.keys()].map((name) => ({ name, alias: undefined }))
        : (Array.isArray(path.includes) ? path.includes : [])
            .filter(isInclude)
            .map((item) =>
              typeof item === "string"
                ? { name: item, alias: undefined }
                : { name: String(item.name), alias: item.alias as string | undefined },
            );
    const prefix =
      path.prefix === true
        ? `${typeof path.alias === "string" && path.alias ? path.alias : cube}_`
        : "";
    for (const item of includes) {
      const kind = kinds.get(item.name);
      if (!kind || excluded.has(item.name)) continue;
      members.push({
        exposed: prefix + (item.alias || item.name),
        kind,
        cube,
        member: item.name,
        joinPath,
      });
    }
  }
  const groups = new Map<string, ExposedMember[]>();
  for (const member of members)
    groups.set(member.exposed, [...(groups.get(member.exposed) ?? []), member]);
  return {
    members,
    collisions: [...groups]
      .filter(([, group]) => group.length > 1)
      .map(([exposed, group]) => ({ exposed, members: group })),
  };
}


export function expandWildcard(draft: SemanticModelDraft, view: NativeObject): NativeObject {
  if (!Array.isArray(view.cubes)) return view;
  const byName = new Map(cubes(draft).map((cube) => [String(cube.name), cube]));
  return {
    ...view,
    cubes: view.cubes.map((path) => {
      if (!isObject(path) || (path.includes !== "*" && path.excludes === undefined)) return path;
      const { excludes, ...rest } = path;
      const excluded = new Set(Array.isArray(excludes) ? excludes.map(String) : []);
      const cube = byName.get(
        String(path.join_path ?? "")
          .split(".")
          .at(-1) ?? "",
      );
      const list: unknown[] =
        path.includes === "*"
          ? [...memberKinds(cube).keys()]
          : Array.isArray(path.includes)
            ? path.includes
            : [];
      return {
        ...rest,
        includes: list.filter(
          (item) => !excluded.has(isObject(item) ? String(item.name) : String(item)),
        ),
      };
    }),
  };
}

export function suggestViewName(draft: SemanticModelDraft, root: string): string {
  return uniqueName(draft, `${root}_view`);
}


export function defaultViewModel(draft: SemanticModelDraft, root: string): ViewModel {
  const cube = cubes(draft).find((c) => c.name === root);
  const dimensions = objects(cube?.dimensions).filter(
    (d) => d.primary_key !== true && !String(d.name).startsWith("__"),
  );
  return {
    roots: [root],
    paths: [
      {
        joinPath: root,
        prefix: false,
        includes: [...dimensions, ...objects(cube?.measures)].map((m) => ({
          name: String(m.name),
        })),
      },
    ],
  };
}






export function defaultMultiViewModel(draft: SemanticModelDraft, roots: string[]): ViewModel {
  const [first, ...rest] = roots;
  if (!first) return { roots: [], paths: [] };
  const base = defaultViewModel(draft, first);
  const taken = new Set(base.paths.flatMap((p) => p.includes.map((i) => i.alias ?? i.name)));
  const paths = [...base.paths];
  for (const root of rest) {
    const cube = cubes(draft).find((c) => c.name === root);
    const measures = objects(cube?.measures);
    const members = measures.length
      ? measures
      : objects(cube?.dimensions).filter(
          (d) => d.primary_key !== true && !String(d.name).startsWith("__"),
        );
    const includes = members.map((m) => {
      const name = String(m.name);
      const item = taken.has(name) ? { name, alias: `${root}_${name}` } : { name };
      taken.add(item.alias ?? name);
      return item;
    });
    paths.push({ joinPath: root, prefix: false, includes });
  }
  return { roots, paths };
}
