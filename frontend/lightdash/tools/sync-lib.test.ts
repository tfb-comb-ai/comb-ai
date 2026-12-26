import { describe, expect, it } from "vitest";
import { findDoc } from "../../lib/docs";
import {
  DEFINES,
  computeClosure,
  exportedNames,
  generateShim,
  checkBackendFiles,
  outPath,
  resolveImport,
  transformSource,
  viteDefineKeys,
} from "./sync-lib";

const tree = (files: Record<string, string>) => ({
  read: (p: string) => files[p] ?? "",
  exists: (p: string) => p in files,
});

describe("resolveImport", () => {
  const { exists } = tree({
    "common/src/index.ts": "",
    "common/src/utils/formatting.ts": "",
    "formula/src/index.ts": "",
    "frontend/src/components/A/index.tsx": "",
    "frontend/src/icons/x.svg": "",
  });
  it("别名与 common 深层路径", () => {
    expect(resolveImport("frontend/src/a.ts", "@lightdash/common", exists)).toEqual({
      kind: "file",
      path: "common/src/index.ts",
      query: "",
    });
    expect(
      resolveImport("frontend/src/a.ts", "@lightdash/common/src/utils/formatting", exists),
    ).toEqual({ kind: "file", path: "common/src/utils/formatting.ts", query: "" });
    expect(resolveImport("frontend/src/a.ts", "@lightdash/formula", exists).kind).toBe("file");
  });
  it("相对路径补扩展名与 index", () => {
    expect(resolveImport("frontend/src/pages/P.tsx", "../components/A", exists)).toEqual({
      kind: "file",
      path: "frontend/src/components/A/index.tsx",
      query: "",
    });
  });
  it("?react 查询串保留", () => {
    expect(resolveImport("frontend/src/a.tsx", "./icons/x.svg?react", exists)).toEqual({
      kind: "file",
      path: "frontend/src/icons/x.svg",
      query: "react",
    });
  });
  it("npm 包取包名；作用域包取两段", () => {
    expect(resolveImport("frontend/src/a.ts", "lodash/get", exists)).toEqual({
      kind: "package",
      name: "lodash",
    });
    expect(resolveImport("frontend/src/a.ts", "@mantine/core", exists)).toEqual({
      kind: "package",
      name: "@mantine/core",
    });
  });
  it("找不到的相对路径", () => {
    expect(resolveImport("frontend/src/a.ts", "./nope", exists).kind).toBe("missing");
  });
});

describe("computeClosure", () => {
  it("走闭包、遇替身边界停、记录包与 svg", () => {
    const t = tree({
      "frontend/src/pages/P.tsx":
        "import A from '../components/A';\nimport { S } from '../features/scheduler/S';\nimport { x } from '@lightdash/common';",
      "frontend/src/components/A/index.tsx":
        "import Icon from './i.svg?react';\nimport { Box } from '@mantine/core';",
      "frontend/src/components/A/i.svg": "<svg/>",
      "frontend/src/features/scheduler/S.tsx": "import 'should-not-be-counted';",
      "common/src/index.ts": "export * from './types';",
      "common/src/types.ts": "export const x = 1;",
    });
    const c = computeClosure({
      entries: ["frontend/src/pages/P.tsx"],
      stubs: ["frontend/src/features/scheduler"],
      ...t,
    });
    expect(c.files).toEqual([
      "common/src/index.ts",
      "common/src/types.ts",
      "frontend/src/components/A/i.svg",
      "frontend/src/components/A/index.tsx",
      "frontend/src/pages/P.tsx",
    ]);
    expect(c.boundary).toEqual({
      "frontend/src/features/scheduler/S.tsx": ["frontend/src/pages/P.tsx"],
    });
    expect(c.packages).toEqual({ "@mantine/core": 1 });
    expect(c.svgReact).toEqual(["frontend/src/components/A/i.svg"]);
    expect(c.missing).toEqual([]);
  });
  it("CSS 里的 composes from、@import、相对 url() 也进闭包（上游 Menu.module.css composes Dropdown.module.css）", () => {
    const t = tree({
      "frontend/src/A.tsx": "import classes from './Menu.module.css';",
      "frontend/src/Menu.module.css":
        ".menu { composes: dropdown from './Dropdown.module.css'; background: url('./bg.png'); }\n@import './base.css';\n.x { background: url(data:image/png;base64,AAA); mask: url(https://cdn/x.svg); }",
      "frontend/src/Dropdown.module.css": ".dropdown { color: red; }",
      "frontend/src/bg.png": "PNG",
      "frontend/src/base.css": "body{}",
    });
    const c = computeClosure({ entries: ["frontend/src/A.tsx"], stubs: [], ...t });
    expect(c.files).toEqual([
      "frontend/src/A.tsx",
      "frontend/src/Dropdown.module.css",
      "frontend/src/Menu.module.css",
      "frontend/src/base.css",
      "frontend/src/bg.png",
    ]);
    expect(c.missing).toEqual([]);
  });
  it("注释里的示例 import 不算（上游 2.302.1 有两处：行注释与 JSDoc）", () => {
    const t = tree({
      "frontend/src/a.ts": [
        "// They are still available via the re-export below: export * from './ee';",
        "/**",
        " * import EChartsReact from './components/Wrapper';",
        " */",
        "const url = 'https://example.com/x'; import b from './b';",
        "export const c = 1; /* from './gone' */",
      ].join("\n"),
      "frontend/src/b.ts": "",
    });
    const c = computeClosure({ entries: ["frontend/src/a.ts"], stubs: [], ...t });
    expect(c.missing).toEqual([]);
    expect(c.files).toEqual(["frontend/src/a.ts", "frontend/src/b.ts"]);
  });
  it("找不到的相对导入记入 missing；字符串里的伪导入不算", () => {
    const t = tree({
      "frontend/src/a.ts": "import b from './b';\nconst msg = `from '${x} label'`;",
    });
    const c = computeClosure({ entries: ["frontend/src/a.ts"], stubs: [], ...t });
    expect(c.missing).toEqual(["frontend/src/a.ts -> ./b"]);
    expect(c.packages).toEqual({});
  });
});

describe("exportedNames", () => {
  it("收集运行时导出，跳过纯类型导出", () => {
    const src = [
      "export const useA = () => 1;",
      "export async function loadB() {}",
      "export function C() {}",
      "export class D {}",
      "export enum E { X }",
      "export type T = string;",
      "export interface I {}",
      "const f = 1, g = 2;",
      "export { f, g as h, type T2 };",
      "export { k } from './k';",
      "export * from './star';",
      "export default C;",
    ].join("\n");
    expect(exportedNames(src)).toEqual({
      names: ["C", "D", "E", "f", "h", "k", "loadB", "useA"],
      enums: { E: "export enum E { X }" },
      hasDefault: true,
      starFrom: ["./star"],
    });
  });
});

describe("exportedNames：解构导出（redux slice 的 actions）", () => {
  it("export const { a, b: c, ...rest } = x 与数组解构都能识别", () => {
    const src = [
      "export const { setSql, resetState, renamed: setMode, ...others } = slice.actions;",
      "export const [first, second] = pair;",
    ].join("\n");
    expect(exportedNames(src).names).toEqual([
      "first",
      "others",
      "resetState",
      "second",
      "setMode",
      "setSql",
    ]);
  });
});

describe("generateShim：redux slice 文件", () => {
  it("action 返回普通对象、默认导出是原样返回 state 的 reducer——dispatch 替身不能抛错", () => {
    const out = generateShim(
      { names: ["setSql", "sqlRunnerSlice", "useThing"], hasDefault: true, starFrom: [] },
      "frontend/src/features/sqlRunner/store/sqlRunnerSlice.ts",
    );
    expect(out).toContain("export const setSql = inertAction;");
    expect(out).toContain("export const sqlRunnerSlice = inertSlice;");
    expect(out).toContain("export const useThing = inertHook;");
    expect(out).toContain("export default inertReducer;");
  });
});

describe("generateShim", () => {
  it("按命名约定生成惰性实现", () => {
    const out = generateShim({
      names: ["useThing", "Modal", "helper"],
      hasDefault: true,
      starFrom: [],
    });
    expect(out.startsWith("// @ts-nocheck\n// SHUZI-SHIM:")).toBe(true);
    expect(out).toContain('from "@/lightdash/adapter/shims/inert"');
    expect(out).toContain("export const useThing = inertHook;");
    expect(out).toContain("export const Modal = inertComponent;");
    expect(out).toContain("export const helper = inertFunction;");
    expect(out).toContain("export default inertComponent;");
  });
});

describe("generateShim：值的种类不能只看名字（1a-1 终审 C1）", () => {
  it("枚举原样复制——Limit.TABLE、LightdashEventType.X 不能读成 undefined", () => {
    const src =
      "export enum Limit {\n    TABLE = 'table',\n    ALL = 'all',\n}\nexport const enum Kind {\n    A = 1,\n}\n";
    const exp = exportedNames(src);
    expect(exp.enums).toEqual({
      Limit: "export enum Limit {\n    TABLE = 'table',\n    ALL = 'all',\n}",
      Kind: "export const enum Kind {\n    A = 1,\n}",
    });
    const out = generateShim(exp);
    expect(out).toContain("export enum Limit {\n    TABLE = 'table',\n    ALL = 'all',\n}");
    expect(out).not.toMatch(/export const (Limit|Kind) =/);
  });
  it("全大写常量用 inertConstant，不是组件", () => {
    const out = generateShim({
      names: ["CUSTOM_WIDTH_OPTIONS", "EMBED_KEY"],
      hasDefault: false,
      starFrom: [],
    });
    expect(out).toContain("export const CUSTOM_WIDTH_OPTIONS = inertConstant;");
    expect(out).toContain("export const EMBED_KEY = inertConstant;");
  });
  it("use* 文件的默认导出是 hook（useProjectUuid 解构 useEmbed() 的返回值）", () => {
    const exp = { names: [], hasDefault: true, starFrom: [] };
    expect(generateShim(exp, "frontend/src/ee/providers/Embed/useEmbed.ts")).toContain(
      "export default inertHook;",
    );
    expect(generateShim(exp, "frontend/src/features/apps/AppPreview.tsx")).toContain(
      "export default inertComponent;",
    );
  });
});

describe("computeClosure：passthrough 与边界匹配", () => {
  it("边界内列为 passthrough 的文件照常进闭包，它的依赖也跟进（仍受边界约束）", () => {
    const t = tree({
      "frontend/src/pages/P.tsx":
        "import useEmbed from '../ee/providers/Embed/useEmbed';\nimport X from '../ee/other';",
      "frontend/src/ee/providers/Embed/useEmbed.ts":
        "import ctx from './context';\nimport { y } from './stubbed';",
      "frontend/src/ee/providers/Embed/context.ts": "export default 1;",
      "frontend/src/ee/providers/Embed/stubbed.ts": "export const y = 1;",
      "frontend/src/ee/other.ts": "export default 1;",
    });
    const c = computeClosure({
      entries: ["frontend/src/pages/P.tsx"],
      stubs: ["frontend/src/ee/"],
      passthrough: [
        "frontend/src/ee/providers/Embed/useEmbed.ts",
        "frontend/src/ee/providers/Embed/context.ts",
      ],
      ...t,
    });
    expect(c.files).toEqual([
      "frontend/src/ee/providers/Embed/context.ts",
      "frontend/src/ee/providers/Embed/useEmbed.ts",
      "frontend/src/pages/P.tsx",
    ]);
    expect(Object.keys(c.boundary)).toEqual([
      "frontend/src/ee/other.ts",
      "frontend/src/ee/providers/Embed/stubbed.ts",
    ]);
  });
  it("边界按路径段匹配：features/sync 不吞掉 features/syncStatus", () => {
    const t = tree({
      "frontend/src/pages/P.tsx":
        "import a from '../features/syncStatus/a';\nimport b from '../features/sync/b';",
      "frontend/src/features/syncStatus/a.ts": "export default 1;",
      "frontend/src/features/sync/b.ts": "export default 1;",
    });
    const c = computeClosure({
      entries: ["frontend/src/pages/P.tsx"],
      stubs: ["frontend/src/features/sync"],
      ...t,
    });
    expect(c.files).toContain("frontend/src/features/syncStatus/a.ts");
    expect(Object.keys(c.boundary)).toEqual(["frontend/src/features/sync/b.ts"]);
  });
});

describe("transformSource", () => {
  it("帮助锚点与 window.open 按主题进入梳子文档，技术标准地址和用户值保留", () => {
    const out = transformSource(
      "frontend/src/components/Docs.tsx",
      `const Docs = () => { const value = 'https://docs.lightdash.com/guides/formula-table-calculations'; const schema = { uri: 'https://lightdash.com/schemas/vega-lite-schema-custom.json' }; return <Anchor href="https://docs.lightdash.com/guides/formula-table-calculations" onClick={() => window.open('https://docs.lightdash.com/references/custom-tooltip', '_blank')}>Help</Anchor>; };`,
    );
    expect(out).toContain('href="/docs?p=explore/formula-functions"');
    expect(out).toContain('window.open("/docs?p=explore/chart-configuration",');
    expect(out).toContain(
      "const value = 'https://docs.lightdash.com/guides/formula-table-calculations'",
    );
    expect(out).toContain("uri: 'https://lightdash.com/schemas/vega-lite-schema-custom.json'");
    expect(transformSource("frontend/src/components/Docs.tsx", out)).toBe(out);
  });
  it("字段、图表与 SQL 模板各自打开对应文档，不导向同一个无关页面", () => {
    const out = transformSource(
      "frontend/src/components/Docs.tsx",
      `const links = [
        { href: 'https://docs.lightdash.com/guides/how-to-create-metrics' },
        { href: 'https://docs.lightdash.com/guides/how-to-create-dimensions' },
        { href: 'https://docs.lightdash.com/references/custom-charts#custom-charts' },
        { href: 'https://docs.lightdash.com/guides/table-calculations/sql-templates' },
        { href: 'https://example.com/guides/how-to-create-metrics' }
      ];`,
    );
    expect(out).toContain('href: "/docs?p=modeling/fields"');
    expect(out).toContain('href: "/docs?p=explore/chart-configuration"');
    expect(out).toContain('href: "/docs?p=explore/table-calculations"');
    expect(out).toContain("href: 'https://example.com/guides/how-to-create-metrics'");
    const targets = [...out.matchAll(/href: "\/docs\?p=([^"]+)"/g)].map((match) => match[1]);
    expect(targets).toHaveLength(4);
    for (const target of targets) expect(findDoc(target), target).not.toBeNull();
  });
  it("报表查询空状态的已登记帮助常量指向取数指南，其他 URL 常量不动", () => {
    const out = transformSource(
      "frontend/src/components/Explorer/ResultsCard/ExplorerResultsNonIdealStates.tsx",
      `const ExploreDocumentationUrl = 'https://docs.lightdash.com/get-started/exploring-data/using-explores/'; const userUrl = 'https://docs.lightdash.com/get-started/exploring-data/using-explores/';`,
    );
    expect(out).toContain('const ExploreDocumentationUrl = "/docs?p=explore/data-analysis"');
    expect(out).toContain(
      "const userUrl = 'https://docs.lightdash.com/get-started/exploring-data/using-explores/'",
    );
  });
  it("react-query 改为 v4 别名，devtools 与已改过的不动（幂等）", () => {
    const src =
      "import { useQuery } from '@tanstack/react-query';\nimport D from '@tanstack/react-query-devtools';\nimport x from \"@tanstack/react-query/build/x\";";
    const once = transformSource("frontend/src/a.ts", src);
    expect(once).toContain("from '@tanstack/react-query-v4';");
    expect(once).toContain("from '@tanstack/react-query-devtools';");
    expect(once).toContain('from "@tanstack/react-query-v4/build/x";');
    expect(transformSource("frontend/src/a.ts", once)).toBe(once);
  });
  it("import.meta.env 的三个已知键换成常量，未知键直接失败", () => {
    const out = transformSource(
      "frontend/src/a.ts",
      "a(import.meta.env.DEV, import.meta.env.VITEST, import.meta.env.BASE_URL);",
    );
    expect(out).toContain('a((process.env.NODE_ENV !== "production"), false, "/");');

    expect(() => transformSource("frontend/src/b.ts", "x(import.meta.env.DEVELOPER)")).toThrow(
      /DEVELOPER/,
    );
    expect(() => transformSource("frontend/src/c.ts", "x(import.meta.env.VITE_SECRET)")).toThrow(
      /VITE_SECRET/,
    );
  });
  it("svg?react 改指生成的组件；只给脚本加一次 ts-nocheck，CSS 不动", () => {
    const out = transformSource("frontend/src/a.tsx", "import I from './i.svg?react';");
    expect(out).toBe("// @ts-nocheck\nimport I from './i.svg.react';");
    expect(transformSource("frontend/src/a.tsx", out)).toBe(out);
    expect(transformSource("frontend/src/a.module.css", ".a{}")).toBe(".a{}");
  });
});

describe("Vite define 全局量（运行时 REACT_QUERY_DEVTOOLS_ENABLED is not defined）", () => {
  it("从上游 vite.config.ts 读出 define 的键", () => {
    const vite =
      "export default defineConfig({\n    define: {\n        __APP_VERSION__: JSON.stringify(x),\n        REACT_QUERY_DEVTOOLS_ENABLED:\n            process.env.X ?? true,\n    },\n    plugins: [a()],\n});";
    expect(viteDefineKeys(vite)).toEqual(["__APP_VERSION__", "REACT_QUERY_DEVTOOLS_ENABLED"]);
  });
  it("脚本里的 define 全局量换成登记的常量，属性名与更长的标识符不动", () => {
    const out = transformSource(
      "frontend/src/a.ts",
      "const v = __APP_VERSION__;\nif (REACT_QUERY_DEVTOOLS_ENABLED) x();\nconst y = MY_REACT_QUERY_DEVTOOLS_ENABLED_2;",
    );
    expect(out).toContain('const v = "shuzi";');
    expect(out).toContain("if (false) x();");
    expect(out).toContain("MY_REACT_QUERY_DEVTOOLS_ENABLED_2");
    expect(Object.keys(DEFINES).sort()).toEqual([
      "REACT_QUERY_DEVTOOLS_ENABLED",
      "__APP_VERSION__",
    ]);
  });
});

describe("outPath", () => {
  it("去掉各包的 src 层", () => {
    expect(outPath("frontend/src/pages/P.tsx")).toBe("frontend/pages/P.tsx");
    expect(outPath("common/src/index.ts")).toBe("common/index.ts");
    expect(outPath("formula/src/index.ts")).toBe("formula/index.ts");
  });
});

describe("checkBackendFiles：后端只认白名单里的纯逻辑文件", () => {
  const dir = "backend/src/services/RenameService";
  const tree: Record<string, string> = {
    [`${dir}/rename.ts`]: "import { getFieldRef } from '@lightdash/common';",
    [`${dir}/rename.test.ts`]:
      "import { cloneDeep } from 'lodash';\nimport { renameSavedChart } from './rename';\nimport { m } from './rename.mock';",
    [`${dir}/rename.mock.ts`]: "import { createRenameFactory } from './rename';",
    [`${dir}/RenameService.ts`]: "import knex from 'knex';\nimport { x } from './rename';",
    "backend/src/ee/thing.ts": "export const x = 1;",
  };
  const read = (p: string) => tree[p];
  const exists = (p: string) => p in tree;
  const ok = [`${dir}/rename.ts`, `${dir}/rename.test.ts`, `${dir}/rename.mock.ts`];

  it("RenameService 的三份通过", () => {
    expect(checkBackendFiles(ok, read, exists)).toEqual([]);
  });
  it("导入了别的包、白名单外的文件、ee/、上游没有的都拒绝", () => {
    expect(
      checkBackendFiles([`${dir}/RenameService.ts`, `${dir}/rename.ts`], read, exists),
    ).toEqual([`${dir}/RenameService.ts：导入了 knex`]);
    expect(checkBackendFiles([`${dir}/rename.test.ts`], read, exists)).toContain(
      `${dir}/rename.test.ts：导入了白名单外的 ./rename`,
    );
    expect(checkBackendFiles(["backend/src/ee/thing.ts"], read, exists)).toEqual([
      "backend/src/ee/thing.ts：在 ee/ 里（企业许可），不得引入",
    ]);
    expect(checkBackendFiles([`${dir}/nope.ts`], read, exists)).toEqual([
      `${dir}/nope.ts：上游没有这个文件`,
    ]);
  });
  it("mock 只能被测试导入", () => {
    const withMock: Record<string, string> = {
      ...tree,
      [`${dir}/rename.ts`]: "import { m } from './rename.mock';",
    };
    expect(
      checkBackendFiles(
        ok,
        (p) => withMock[p],
        (p) => p in withMock,
      ),
    ).toContain(`${dir}/rename.ts：只有测试能导入 ./rename.mock`);
  });
  it("outPath 去掉 backend/src/", () => {
    expect(outPath(`${dir}/rename.ts`)).toBe("backend/services/RenameService/rename.ts");
  });
});
