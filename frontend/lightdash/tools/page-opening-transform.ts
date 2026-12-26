
import { parse } from "@babel/parser";
import type { Node } from "@babel/types";

type Ast = Node & { [key: string]: unknown };


export function transformExplorePageOpening(path: string, source: string): string {
  if (!/^frontend\/(?:src\/)?pages\/Explorer\.tsx$/.test(path)) return source;
  if (source.includes("@/lightdash/adapter/explore-page-opening")) return source;
  const ast = parse(source, { sourceType: "module", plugins: ["typescript", "jsx"] });
  const edits: { start: number; end: number; text: string }[] = [];
  let component = false;
  let sidebar = false;
  function visit(node: Ast) {
    if (node.type === "VariableDeclarator" && (node.id as Ast)?.name === "ExplorerContent") {
      const init = node.init as Ast;
      const callback = (init.arguments as Ast[] | undefined)?.[0];
      const body = callback?.body as Ast | undefined;
      if (body?.type !== "BlockStatement") throw new Error("ExplorerContent 缺少组件函数体");
      edits.push({
        start: body.start! + 1,
        end: body.start! + 1,
        text: "\n    const handleOpenExplore = useExplorePageOpening(); // SHUZI-PATCH\n",
      });
      component = true;
    }
    if (node.type === "JSXOpeningElement" && (node.name as Ast)?.name === "ExploreSideBar") {
      if ((node.attributes as Ast[]).some((a) => (a.name as Ast)?.name === "onExploreClick"))
        throw new Error("ExploreSideBar 已有 onExploreClick，需重新核对宿主接缝");
      edits.push({
        start: (node.name as Ast).end!,
        end: (node.name as Ast).end!,
        text: " onExploreClick={handleOpenExplore}",
      });
      sidebar = true;
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        for (const child of value) if (child && typeof child.type === "string") visit(child);
      } else if (value && typeof value === "object" && "type" in value) visit(value as Ast);
    }
  }
  visit(ast as unknown as Ast);
  if (!component || !sidebar) throw new Error("取数目录缺少公开导航接缝，需核对上游页面");
  let result = source;
  for (const edit of edits.sort((a, b) => b.start - a.start))
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
  const insertion = result.startsWith("// @ts-nocheck\n") ? "// @ts-nocheck\n".length : 0;
  return (
    result.slice(0, insertion) +
    'import { useExplorePageOpening } from "@/lightdash/adapter/explore-page-opening"; // SHUZI-PATCH\n' +
    result.slice(insertion)
  );
}
