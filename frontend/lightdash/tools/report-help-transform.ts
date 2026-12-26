
import { parse } from "@babel/parser";
import type { Node } from "@babel/types";

type Ast = Node & { [key: string]: unknown };
const DOCS: Record<string, string> = {
  "/": "/docs",
  "/guides/formula-table-calculations": "/docs?p=explore/formula-functions",
  "/guides/table-calculations/sql-templates": "/docs?p=explore/table-calculations",
  "/guides/how-to-create-metrics": "/docs?p=modeling/fields",
  "/guides/how-to-create-dimensions": "/docs?p=modeling/fields",
  "/references/custom-charts": "/docs?p=explore/chart-configuration",
  "/references/custom-tooltip": "/docs?p=explore/chart-configuration",
  "/get-started/exploring-data/using-explores": "/docs?p=explore/data-analysis",

  "/self-host/update-lightdash": "/docs",
  "/guides/cli/how-to-use-lightdash-deploy": "/docs",
};

function localDoc(href: string): string | undefined {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" || url.hostname !== "docs.lightdash.com") return undefined;
  return DOCS[url.pathname.replace(/\/+$/, "") || "/"];
}

function isHelpSite(path: string, node: Ast, ancestors: Ast[]): boolean {
  const parent = ancestors.at(-1);
  if (parent?.type === "JSXAttribute") return (parent.name as Ast)?.name === "href";
  if (parent?.type === "JSXExpressionContainer") {
    const attribute = ancestors.at(-2);
    return attribute?.type === "JSXAttribute" && (attribute.name as Ast)?.name === "href";
  }
  if (parent?.type === "ObjectProperty" && parent.value === node)
    return ((parent.key as Ast)?.name ?? (parent.key as Ast)?.value) === "href";
  if (parent?.type === "CallExpression" && (parent.arguments as Ast[])[0] === node) {
    const callee = parent.callee as Ast;
    return (
      callee.type === "MemberExpression" &&
      (callee.object as Ast)?.name === "window" &&
      (callee.property as Ast)?.name === "open"
    );
  }
  return (
    parent?.type === "VariableDeclarator" &&
    (parent.id as Ast)?.name === "ExploreDocumentationUrl" &&
    path.endsWith("/ExplorerResultsNonIdealStates.tsx")
  );
}

/* SHUZI-PATCH */
export function transformReportHelpLinks(path: string, source: string): string {
  if (
    !/^frontend\/(?:src\/)?/.test(path) ||
    !/\.[jt]sx?$/.test(path) ||
    /\.test\./.test(path) ||
    source.includes("SHUZI-SHIM") ||
    !source.includes("https://docs.lightdash.com/")
  )
    return source;
  const ast = parse(source, {
    sourceType: "module",
    plugins: /x$/.test(path) ? ["typescript", "jsx"] : ["typescript"],
  });
  const edits: { start: number; end: number; text: string }[] = [];
  function visit(node: Ast, ancestors: Ast[]) {
    if (node.type === "StringLiteral" && isHelpSite(path, node, ancestors)) {
      const target = localDoc(String(node.value));
      if (target) edits.push({ start: node.start!, end: node.end!, text: JSON.stringify(target) });
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        for (const child of value)
          if (child && typeof child.type === "string") visit(child, [...ancestors, node]);
      } else if (value && typeof value === "object" && "type" in value)
        visit(value as Ast, [...ancestors, node]);
    }
  }
  visit(ast as unknown as Ast, []);
  if (!edits.length) return source;
  let out = source;
  for (const edit of edits.sort((a, b) => b.start - a.start))
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  if (out.includes("// SHUZI-HELP-LINKS:")) return out;
  const marker =
    "// SHUZI-HELP-LINKS: tools/report-help-transform.ts 的受控帮助链接变换；不手改。\n";
  return out.startsWith("// @ts-nocheck\n")
    ? "// @ts-nocheck\n" + marker + out.slice(15)
    : marker + out;
}
